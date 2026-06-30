package main

import (
	"encoding/json"
	"log"
	"net/http"

	"laobengjia-room-server/internal/config"
	"laobengjia-room-server/internal/ws"
)

func main() {
	cfg := config.Load()
	hub := ws.NewHub(cfg.WriteTimeout, cfg.RoomTTL, cfg.DisconnectTimeout, cfg.PayloadLimit, cfg.AllowedOrigin)
	hub.StartCleanup()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	mux.HandleFunc("/rooms", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		roomID := hub.CreateRoom()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"roomId": roomID})
	})
	mux.HandleFunc("/ws", hub.ServeWS)

	log.Printf("room server listening on %s", cfg.Addr)
	if err := http.ListenAndServe(cfg.Addr, mux); err != nil {
		log.Fatal(err)
	}
}
