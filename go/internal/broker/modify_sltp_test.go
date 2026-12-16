package broker

import "testing"

func TestValidateModifySLTPAllowsUnsetStop(t *testing.T) {
	if err := validateModifySLTP(1, 0, 3731.65, 3732.22, 3732.60); err != nil {
		t.Fatalf("sell TP-only modify rejected: %v", err)
	}
	if err := validateModifySLTP(0, 0, 3740, 3732.22, 3732.60); err != nil {
		t.Fatalf("buy TP-only modify rejected: %v", err)
	}
	if err := validateModifySLTP(1, 3732.50, 3731.65, 3732.22, 3732.60); err == nil {
		t.Fatal("sell SL below ask was accepted")
	}
}
