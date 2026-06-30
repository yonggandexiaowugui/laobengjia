package config

import (
	"os"
	"strconv"
	"time"
)

type Config struct {
	Addr              string
	AllowedOrigin     string
	RoomTTL           time.Duration
	DisconnectTimeout time.Duration
	WriteTimeout      time.Duration
	PayloadLimit      int64
}

func Load() Config {
	return Config{
		Addr:              env("ROOM_SERVER_ADDR", ":8080"),
		AllowedOrigin:     env("ROOM_ALLOWED_ORIGIN", "*"),
		RoomTTL:           durationEnv("ROOM_TTL_SECONDS", 10*time.Minute),
		DisconnectTimeout: durationEnv("ROOM_DISCONNECT_SECONDS", 10*time.Second),
		WriteTimeout:      durationEnv("ROOM_WRITE_SECONDS", 5*time.Second),
		PayloadLimit:      int64Env("ROOM_PAYLOAD_LIMIT", 2048),
	}
}

func env(key, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func durationEnv(key string, fallback time.Duration) time.Duration {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	seconds, err := strconv.Atoi(value)
	if err != nil || seconds <= 0 {
		return fallback
	}
	return time.Duration(seconds) * time.Second
}

func int64Env(key string, fallback int64) int64 {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	n, err := strconv.ParseInt(value, 10, 64)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}
