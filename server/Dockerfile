FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN go build -o /out/room-server ./cmd/room-server

FROM alpine:3.20
WORKDIR /app
COPY --from=build /out/room-server /app/room-server
ENV ROOM_SERVER_ADDR=:8080
EXPOSE 8080
CMD ["/app/room-server"]
