package broker

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// loadMT5Password returns the MT5 password without ever logging it.
//
// Sources, in order:
//  1. MT5_PASSWORD environment variable (transient injection).
//  2. MT5_PASSWORD_FILE pointing at a private credential file.
//  3. $CREDENTIALS_DIRECTORY/mt5_password, as provided by systemd
//     LoadCredential= / LoadCredentialEncrypted= (tmpfs, mode 0400).
//
// A credential file must be a regular file with no group/other
// permissions; anything looser fails closed instead of being read.
func loadMT5Password() (string, error) {
	if password := os.Getenv("MT5_PASSWORD"); password != "" {
		return password, nil
	}
	path := os.Getenv("MT5_PASSWORD_FILE")
	if path == "" {
		if dir := os.Getenv("CREDENTIALS_DIRECTORY"); dir != "" {
			path = filepath.Join(dir, "mt5_password")
		}
	}
	if path == "" {
		return "", errors.New("MT5 password is required via MT5_PASSWORD, MT5_PASSWORD_FILE, or systemd credential mt5_password")
	}
	return readCredentialFile(path)
}

func readCredentialFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("MT5 credential file is not readable: %w", err)
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("MT5 credential file must be a regular file")
	}
	if info.Mode().Perm()&0o077 != 0 {
		return "", errors.New("MT5 credential file must have no group/other permissions (chmod 600)")
	}
	if info.Size() > 512 {
		return "", errors.New("MT5 credential file is unexpectedly large")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("MT5 credential file is not readable: %w", err)
	}
	// Only the trailing newline a credential tool may add is stripped;
	// other whitespace could be part of the password itself.
	password := strings.TrimRight(string(raw), "\r\n")
	if password == "" {
		return "", errors.New("MT5 credential file is empty")
	}
	return password, nil
}
