package broker

import (
	"os"
	"path/filepath"
	"testing"
)

func writeCred(t *testing.T, dir, name, content string, perm os.FileMode) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(content), perm); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, perm); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLoadMT5PasswordEnvWins(t *testing.T) {
	t.Setenv("MT5_PASSWORD", "from-env")
	t.Setenv("MT5_PASSWORD_FILE", "/nonexistent")
	got, err := loadMT5Password()
	if err != nil || got != "from-env" {
		t.Fatalf("got %q, err %v", got, err)
	}
}

func TestLoadMT5PasswordFromFileTrimsNewlineOnly(t *testing.T) {
	t.Setenv("MT5_PASSWORD", "")
	path := writeCred(t, t.TempDir(), "pw", " secret \r\n", 0o600)
	t.Setenv("MT5_PASSWORD_FILE", path)
	got, err := loadMT5Password()
	if err != nil || got != " secret " {
		t.Fatalf("got %q, err %v", got, err)
	}
}

func TestLoadMT5PasswordFromSystemdCredentialsDir(t *testing.T) {
	t.Setenv("MT5_PASSWORD", "")
	t.Setenv("MT5_PASSWORD_FILE", "")
	dir := t.TempDir()
	writeCred(t, dir, "mt5_password", "from-systemd\n", 0o400)
	t.Setenv("CREDENTIALS_DIRECTORY", dir)
	got, err := loadMT5Password()
	if err != nil || got != "from-systemd" {
		t.Fatalf("got %q, err %v", got, err)
	}
}

func TestLoadMT5PasswordRejectsLoosePermissions(t *testing.T) {
	t.Setenv("MT5_PASSWORD", "")
	path := writeCred(t, t.TempDir(), "pw", "secret\n", 0o644)
	t.Setenv("MT5_PASSWORD_FILE", path)
	if _, err := loadMT5Password(); err == nil {
		t.Fatal("expected error for group/other-readable credential file")
	}
}

func TestLoadMT5PasswordMissing(t *testing.T) {
	t.Setenv("MT5_PASSWORD", "")
	t.Setenv("MT5_PASSWORD_FILE", "")
	t.Setenv("CREDENTIALS_DIRECTORY", "")
	if _, err := loadMT5Password(); err == nil {
		t.Fatal("expected error when no credential source is configured")
	}
}
