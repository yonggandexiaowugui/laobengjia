package ws

import (
	"crypto/rand"
	"encoding/base32"
	"strings"
	"time"
)

const (
	RoleHost  = "host"
	RoleGuest = "guest"

	StatusWaiting   = "waiting"
	StatusReady     = "ready"
	StatusCountdown = "countdown"
	StatusPlaying   = "playing"
	StatusSettled   = "settled"
)

type Player struct {
	ClientID string
	Role     string
	Conn     *Conn
	Ready    bool
	Online   bool
	LastSeen time.Time
}

type Room struct {
	ID        string
	Status    string
	Players   map[string]*Player
	CreatedAt time.Time
	UpdatedAt time.Time
	StartAt   time.Time
	Settled   bool
}

func NewRoom(id string) *Room {
	now := time.Now()
	return &Room{
		ID:        id,
		Status:    StatusWaiting,
		Players:   make(map[string]*Player, 2),
		CreatedAt: now,
		UpdatedAt: now,
	}
}

func NewRoomID() string {
	buf := make([]byte, 10)
	_, _ = rand.Read(buf)
	return strings.TrimRight(base32.StdEncoding.EncodeToString(buf), "=")
}

func (r *Room) UpsertPlayer(clientID, role string, conn *Conn) *Player {
	player := r.Players[clientID]
	if player == nil {
		player = &Player{ClientID: clientID, Role: role}
		r.Players[clientID] = player
	}
	player.Role = role
	player.Conn = conn
	player.Online = true
	player.LastSeen = time.Now()
	r.UpdatedAt = player.LastSeen
	return player
}

func (r *Room) RemoveConnection(clientID string) {
	if player := r.Players[clientID]; player != nil {
		player.Online = false
		player.Ready = false
		player.Conn = nil
		player.LastSeen = time.Now()
		r.UpdatedAt = player.LastSeen
	}
}

func (r *Room) IsEmpty() bool {
	for _, player := range r.Players {
		if player.Online {
			return false
		}
	}
	return true
}

func (r *Room) CanJoin(role string) bool {
	if r.Settled {
		return false
	}
	if role != RoleHost && role != RoleGuest {
		return false
	}
	for _, player := range r.Players {
		if player.Role == role && player.Online {
			return false
		}
	}
	return len(r.Players) < 2 || r.hasRole(role)
}

func (r *Room) hasRole(role string) bool {
	for _, player := range r.Players {
		if player.Role == role {
			return true
		}
	}
	return false
}

func (r *Room) BothOnline() bool {
	return r.onlineByRole(RoleHost) != nil && r.onlineByRole(RoleGuest) != nil
}

func (r *Room) BothReady() bool {
	host := r.onlineByRole(RoleHost)
	guest := r.onlineByRole(RoleGuest)
	return host != nil && guest != nil && host.Ready && guest.Ready
}

func (r *Room) onlineByRole(role string) *Player {
	for _, player := range r.Players {
		if player.Role == role && player.Online {
			return player
		}
	}
	return nil
}

func (r *Room) Opponent(clientID string) *Player {
	for _, player := range r.Players {
		if player.ClientID != clientID && player.Online {
			return player
		}
	}
	return nil
}

func (r *Room) StatePayload() RoomStatePayload {
	players := make([]PlayerState, 0, len(r.Players))
	for _, player := range r.Players {
		players = append(players, PlayerState{
			ClientID: player.ClientID,
			Role:     player.Role,
			Online:   player.Online,
			Ready:    player.Ready,
		})
	}
	return RoomStatePayload{RoomID: r.ID, Status: r.Status, Players: players}
}
