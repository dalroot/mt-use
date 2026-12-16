package broker

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestDeviceIDStableAcrossStarts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "run", ".device-id-test")
	t.Setenv("MT5_DEVICE_ID_FILE", path)
	first, err := loadOrCreateDeviceID(123, "Broker-Server")
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 16 {
		t.Fatalf("device id length = %d, want 16", len(first))
	}
	second, err := loadOrCreateDeviceID(123, "Broker-Server")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatal("device id changed across starts; prop analytics would count a new device")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("device id file mode = %o, want 600", info.Mode().Perm())
	}
}

func TestDeviceIDReplacesCorruptFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".device-id-test")
	if err := os.WriteFile(path, []byte("not-hex"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MT5_DEVICE_ID_FILE", path)
	id, err := loadOrCreateDeviceID(123, "Broker-Server")
	if err != nil {
		t.Fatal(err)
	}
	again, err := loadOrCreateDeviceID(123, "Broker-Server")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(id, again) {
		t.Fatal("replaced device id is not stable")
	}
}
