package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/mt-use/mtused/internal/broker"
	"github.com/mt-use/mtused/internal/daemon"
)

func main() {
	mock := flag.Bool("mock", false, "run with mock broker session")
	socket := flag.String("socket", "", "unix socket path")
	flag.Parse()

	socketPath := *socket
	if socketPath == "" {
		runtimeDir := os.Getenv("XDG_RUNTIME_DIR")
		if runtimeDir == "" {
			runtimeDir = os.TempDir()
		}
		socketPath = filepath.Join(runtimeDir, "mt-use.sock")
	}
	var session broker.Session = &broker.DirectSession{}
	if *mock {
		session = broker.MockSession{}
	}
	d := &daemon.Daemon{SocketPath: socketPath, Session: session, Mock: *mock}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := d.Start(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	health, _ := json.Marshal(map[string]any{"ok": true, "event": "daemon_started", "implementation": "go", "socket": socketPath, "mock": *mock})
	fmt.Println(string(health))
	<-ctx.Done()
	_ = d.Close()
}
