package ws

import (
	"encoding/json"
	"log"
	"net/http"
	"sync"
	"time"
)

type Hub struct {
	mu                sync.Mutex
	rooms             map[string]*Room
	writeTimeout      time.Duration
	roomTTL           time.Duration
	disconnectTimeout time.Duration
	payloadLimit      int64
	allowedOrigin     string
}

func NewHub(writeTimeout, roomTTL, disconnectTimeout time.Duration, payloadLimit int64, allowedOrigin string) *Hub {
	return &Hub{
		rooms:             make(map[string]*Room),
		writeTimeout:      writeTimeout,
		roomTTL:           roomTTL,
		disconnectTimeout: disconnectTimeout,
		payloadLimit:      payloadLimit,
		allowedOrigin:     allowedOrigin,
	}
}

func (h *Hub) CreateRoom() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	for {
		id := NewRoomID()
		if _, exists := h.rooms[id]; !exists {
			h.rooms[id] = NewRoom(id)
			return id
		}
	}
}

func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request) {
	roomID := r.URL.Query().Get("roomId")
	clientID := r.URL.Query().Get("clientId")
	role := r.URL.Query().Get("role")
	if roomID == "" || clientID == "" || (role != RoleHost && role != RoleGuest) {
		http.Error(w, "invalid roomId/clientId/role", http.StatusBadRequest)
		return
	}

	conn, err := Upgrade(w, r, h.allowedOrigin)
	if err != nil {
		log.Printf("upgrade failed: %v", err)
		return
	}

	room, ok := h.join(roomID, clientID, role, conn)
	if !ok {
		_ = conn.WriteJSON(Message{Type: TypeError, RoomID: roomID, ClientID: clientID, Timestamp: nowMs(), Payload: payload(ErrorPayload{Message: "room is full or settled"})}, h.writeTimeout)
		_ = conn.Close()
		return
	}

	h.broadcastRoomState(room)
	h.readLoop(roomID, clientID, conn)
}

func (h *Hub) join(roomID, clientID, role string, conn *Conn) (*Room, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	room := h.rooms[roomID]
	if room == nil {
		room = NewRoom(roomID)
		h.rooms[roomID] = room
	}
	if !room.CanJoin(role) {
		return nil, false
	}
	room.UpsertPlayer(clientID, role, conn)
	return room, true
}

func (h *Hub) readLoop(roomID, clientID string, conn *Conn) {
	defer func() {
		h.disconnect(roomID, clientID)
		_ = conn.Close()
	}()

	for {
		var msg Message
		if err := conn.ReadJSON(h.payloadLimit, &msg); err != nil {
			return
		}
		if msg.Type == "" {
			h.sendError(conn, roomID, clientID, "invalid message")
			continue
		}
		msg.RoomID = roomID
		msg.ClientID = clientID
		msg.Timestamp = nowMs()
		h.handleMessage(msg)
	}
}

func (h *Hub) handleMessage(msg Message) {
	h.mu.Lock()
	room := h.rooms[msg.RoomID]
	if room == nil || room.Settled {
		h.mu.Unlock()
		return
	}
	player := room.Players[msg.ClientID]
	if player == nil {
		h.mu.Unlock()
		return
	}
	player.LastSeen = time.Now()
	room.UpdatedAt = player.LastSeen

	switch msg.Type {
	case TypePing:
		conn := player.Conn
		h.mu.Unlock()
		h.write(conn, Message{Type: TypePong, RoomID: msg.RoomID, ClientID: msg.ClientID, Timestamp: nowMs()})
		return
	case TypeReady:
		var p ReadyPayload
		_ = json.Unmarshal(msg.Payload, &p)
		player.Ready = p.Ready
		if room.BothReady() && room.Status != StatusCountdown && room.Status != StatusPlaying {
			room.Status = StatusCountdown
			room.StartAt = time.Now().Add(3 * time.Second)
			start := Message{Type: TypeStart, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(StartPayload{ServerNowMs: nowMs(), StartAtMs: room.StartAt.UnixNano() / 1e6, CountdownMs: 3000})}
			state := Message{Type: TypeRoomState, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(room.StatePayload())}
			conns := roomConns(room)
			h.mu.Unlock()
			h.broadcast(conns, state)
			h.broadcast(conns, start)
			return
		}
		state := Message{Type: TypeRoomState, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(room.StatePayload())}
		conns := roomConns(room)
		h.mu.Unlock()
		h.broadcast(conns, state)
		return
	case TypeProgress, TypeEmoji, TypeSignal:
		conns := opponentConns(room, msg.ClientID)
		h.mu.Unlock()
		h.broadcast(conns, msg)
		return
	case TypeResult:
		var p ResultPayload
		_ = json.Unmarshal(msg.Payload, &p)
		room.Settled = true
		room.Status = StatusSettled
		if p.Outcome == "lose" {
			p.LoserID = msg.ClientID
			if opponent := room.Opponent(msg.ClientID); opponent != nil {
				p.WinnerID = opponent.ClientID
			}
		} else if p.Outcome == "win" {
			p.WinnerID = msg.ClientID
			if opponent := room.Opponent(msg.ClientID); opponent != nil {
				p.LoserID = opponent.ClientID
			}
		}
		result := Message{Type: TypeResult, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(p)}
		conns := roomConns(room)
		h.mu.Unlock()
		h.broadcast(conns, result)
		return
	case TypeLeave:
		room.RemoveConnection(msg.ClientID)
		state := Message{Type: TypeRoomState, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(room.StatePayload())}
		conns := roomConns(room)
		h.mu.Unlock()
		h.broadcast(conns, state)
		return
	default:
		conn := player.Conn
		h.mu.Unlock()
		h.sendError(conn, msg.RoomID, msg.ClientID, "unsupported message type")
		return
	}
}

func (h *Hub) disconnect(roomID, clientID string) {
	h.mu.Lock()
	room := h.rooms[roomID]
	if room == nil {
		h.mu.Unlock()
		return
	}
	room.RemoveConnection(clientID)
	state := Message{Type: TypeRoomState, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(room.StatePayload())}
	conns := roomConns(room)
	h.mu.Unlock()
	h.broadcast(conns, state)

	go func() {
		time.Sleep(h.disconnectTimeout)
		h.settleDisconnected(roomID)
	}()
}

func (h *Hub) settleDisconnected(roomID string) {
	h.mu.Lock()
	room := h.rooms[roomID]
	if room == nil || room.Settled || room.Status == StatusWaiting {
		h.mu.Unlock()
		return
	}
	var online *Player
	var offline *Player
	for _, player := range room.Players {
		if player.Online {
			online = player
		} else {
			offline = player
		}
	}
	if online == nil || offline == nil || time.Since(offline.LastSeen) < h.disconnectTimeout {
		h.mu.Unlock()
		return
	}
	room.Settled = true
	room.Status = StatusSettled
	result := Message{Type: TypeResult, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(ResultPayload{Outcome: "win", Reason: "opponent-left", WinnerID: online.ClientID, LoserID: offline.ClientID})}
	conns := roomConns(room)
	h.mu.Unlock()
	h.broadcast(conns, result)
}

func (h *Hub) StartCleanup() {
	ticker := time.NewTicker(time.Minute)
	go func() {
		for range ticker.C {
			h.cleanup()
		}
	}()
}

func (h *Hub) cleanup() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for id, room := range h.rooms {
		if room.IsEmpty() && time.Since(room.UpdatedAt) > h.roomTTL {
			delete(h.rooms, id)
		}
		if room.Settled && time.Since(room.UpdatedAt) > time.Minute {
			delete(h.rooms, id)
		}
	}
}

func (h *Hub) broadcastRoomState(room *Room) {
	msg := Message{Type: TypeRoomState, RoomID: room.ID, Timestamp: nowMs(), Payload: payload(room.StatePayload())}
	h.broadcast(roomConns(room), msg)
}

func (h *Hub) broadcast(conns []*Conn, msg Message) {
	for _, conn := range conns {
		h.write(conn, msg)
	}
}

func (h *Hub) write(conn *Conn, msg Message) {
	if conn == nil {
		return
	}
	if err := conn.WriteJSON(msg, h.writeTimeout); err != nil {
		log.Printf("write failed: %v", err)
	}
}

func (h *Hub) sendError(conn *Conn, roomID, clientID, text string) {
	h.write(conn, Message{Type: TypeError, RoomID: roomID, ClientID: clientID, Timestamp: nowMs(), Payload: payload(ErrorPayload{Message: text})})
}

func roomConns(room *Room) []*Conn {
	conns := make([]*Conn, 0, 2)
	for _, player := range room.Players {
		if player.Online && player.Conn != nil {
			conns = append(conns, player.Conn)
		}
	}
	return conns
}

func opponentConns(room *Room, clientID string) []*Conn {
	conns := make([]*Conn, 0, 1)
	for _, player := range room.Players {
		if player.ClientID != clientID && player.Online && player.Conn != nil {
			conns = append(conns, player.Conn)
		}
	}
	return conns
}

func nowMs() int64 {
	return time.Now().UnixNano() / 1e6
}
