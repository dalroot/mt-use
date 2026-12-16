package broker

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestRunDirHonorsEnvOverride(t *testing.T) {
	t.Setenv("MT_USE_RUN_DIR", "/tmp/fixed-run")
	if got := runDir(); got != "/tmp/fixed-run" {
		t.Fatalf("runDir = %q, want env override", got)
	}
	if got := sessionStatePath(12345, "Broker-Server"); got != filepath.Join("/tmp/fixed-run", ".session-Broker-Server-12345.json") {
		t.Fatalf("sessionStatePath = %q, want under MT_USE_RUN_DIR", got)
	}
	if got := deviceIDPath(12345, "Broker-Server"); got != filepath.Join("/tmp/fixed-run", ".device-id-Broker-Server-12345") {
		t.Fatalf("deviceIDPath = %q, want under MT_USE_RUN_DIR", got)
	}
}

func TestWSUpgradePresentsWindowsBrowserIdentity(t *testing.T) {
	lines := wsUpgradeLines(Endpoint{Host: "terminal.example.com", Port: 443, Path: "/terminal"}, "dGhlIHNhbXBsZSBub25jZQ==", "wt_dtoken=abc")
	head := strings.Join(lines, "\r\n")
	for _, want := range []string{
		"User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
		"Origin: https://terminal.example.com",
		"Referer: https://terminal.example.com/terminal",
		"Cookie: wt_dtoken=abc",
	} {
		if !strings.Contains(head, want) {
			t.Fatalf("upgrade head missing %q:\n%s", want, head)
		}
	}
	for _, banned := range []string{"mt-used-go", "direct-protocol"} {
		if strings.Contains(head, banned) {
			t.Fatalf("upgrade head still carries bot marker %q:\n%s", banned, head)
		}
	}
}

func TestUserAgentEnvOverride(t *testing.T) {
	t.Setenv("MT_USE_USER_AGENT", "Custom/1.0")
	if got := userAgent(); got != "Custom/1.0" {
		t.Fatalf("userAgent = %q, want env override", got)
	}
}
