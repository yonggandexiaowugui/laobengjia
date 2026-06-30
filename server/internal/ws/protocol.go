package ws

import "encoding/json"

const (
	TypeReady     = "ready"
	TypeStart     = "start"
	TypeProgress  = "progress"
	TypeResult    = "result"
	TypeEmoji     = "emoji"
	TypeLeave     = "leave"
	TypePing      = "ping"
	TypePong      = "pong"
	TypeRoomState = "room_state"
	TypeError     = "error"
	TypeSignal    = "signal" // WebRTC 信令转发（offer/answer/ice），仅转发给对手
)

type Message struct {
	Type      string          `json:"type"`
	RoomID    string          `json:"roomId,omitempty"`
	ClientID  string          `json:"clientId,omitempty"`
	Seq       int64           `json:"seq,omitempty"`
	Timestamp int64           `json:"timestamp,omitempty"`
	Payload   json.RawMessage `json:"payload,omitempty"`
}

type PlayerState struct {
	ClientID string `json:"clientId"`
	Role     string `json:"role"`
	Online   bool   `json:"online"`
	Ready    bool   `json:"ready"`
}

type RoomStatePayload struct {
	RoomID  string        `json:"roomId"`
	Status  string        `json:"status"`
	Players []PlayerState `json:"players"`
}

type ReadyPayload struct {
	Ready bool `json:"ready"`
}

type StartPayload struct {
	ServerNowMs int64 `json:"serverNowMs"`
	StartAtMs   int64 `json:"startAtMs"`
	CountdownMs int64 `json:"countdownMs"`
}

type ResultPayload struct {
	Outcome    string `json:"outcome"`
	Reason     string `json:"reason,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	WinnerID   string `json:"winnerId,omitempty"`
	LoserID    string `json:"loserId,omitempty"`
}

type ErrorPayload struct {
	Message string `json:"message"`
}

func payload(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}
