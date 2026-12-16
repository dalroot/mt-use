package broker

import (
	"bytes"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

func testSessionState() *persistedSession {
	token := make([]byte, 160)
	for i := range token {
		token[i] = byte(i + 1)
	}
	return &persistedSession{
		Server:   "Broker-Server",
		Login:    12345,
		Host:     "broker.example.com",
		DeviceID: hex.EncodeToString(bytes.Repeat([]byte{7}, 16)),
		Token:    hex.EncodeToString(token),
		UM:       99,
		Cookie:   "wt_dtoken=test-cookie",
	}
}

func TestPersistedSessionRoundTripAcrossRestarts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "run", ".session-test.json")
	t.Setenv("MT5_SESSION_FILE", path)
	want := testSessionState()
	if err := savePersistedSession(want); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("session file mode = %o, want 600 (it holds a login token)", info.Mode().Perm())
	}
	// A fresh process start must recover the exact resume identity.
	got, err := loadPersistedSession(12345, "Broker-Server")
	if err != nil {
		t.Fatal(err)
	}
	if got == nil {
		t.Fatal("persisted session not loaded after restart")
	}
	token, ok := got.tokenBytes()
	if !ok || hex.EncodeToString(token) != want.Token {
		t.Fatal("token changed across restart; resume would need a password login")
	}
	if got.Cookie != want.Cookie || got.UM != want.UM || got.DeviceID != want.DeviceID {
		t.Fatal("cookie/um/device identity changed across restart")
	}
}

func TestPersistedSessionRejectsOtherAccountAndCorruptFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".session-test.json")
	t.Setenv("MT5_SESSION_FILE", path)
	if err := savePersistedSession(testSessionState()); err != nil {
		t.Fatal(err)
	}
	if got, _ := loadPersistedSession(999, "Broker-Server"); got != nil {
		t.Fatal("session for a different login must not be resumed")
	}
	if got, _ := loadPersistedSession(12345, "Other-Server"); got != nil {
		t.Fatal("session for a different server must not be resumed")
	}
	if err := os.WriteFile(path, []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := loadPersistedSession(12345, "Broker-Server"); err != nil || got != nil {
		t.Fatalf("corrupt session = %v, %v; want nil, nil", got, err)
	}
}

func TestPersistedSessionTightensPermissions(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".session-test.json")
	t.Setenv("MT5_SESSION_FILE", path)
	if err := savePersistedSession(testSessionState()); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPersistedSession(12345, "Broker-Server"); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(path)
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("session file mode = %o, want tightened to 600", info.Mode().Perm())
	}
}

func TestUsableToken(t *testing.T) {
	if usableToken(nil) || usableToken(make([]byte, 160)) || usableToken(make([]byte, 159)) {
		t.Fatal("empty/short/zero token must not be resumed")
	}
	token := make([]byte, 160)
	token[0] = 1
	if !usableToken(token) {
		t.Fatal("160-byte non-zero token must be resumable")
	}
}

func TestDeletePersistedSession(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".session-test.json")
	t.Setenv("MT5_SESSION_FILE", path)
	if err := savePersistedSession(testSessionState()); err != nil {
		t.Fatal(err)
	}
	if err := deletePersistedSession(12345, "Broker-Server"); err != nil {
		t.Fatal(err)
	}
	if got, _ := loadPersistedSession(12345, "Broker-Server"); got != nil {
		t.Fatal("deleted session must not resume (explicit logout)")
	}
	if err := deletePersistedSession(12345, "Broker-Server"); err != nil {
		t.Fatal("deleting a missing session must be a no-op")
	}
}
