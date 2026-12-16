package broker

import "testing"

func TestTimeframeValueParityWithNode(t *testing.T) {
	cases := map[string]struct {
		value   uint16
		seconds int
	}{
		"M1": {1, 60}, "M2": {2, 120}, "M3": {3, 180}, "M4": {4, 240},
		"M5": {5, 300}, "M6": {6, 360}, "M10": {10, 600}, "M12": {12, 720},
		"M15": {15, 900}, "M20": {20, 1200}, "M30": {30, 1800},
		"H1": {16385, 3600}, "H2": {16386, 7200}, "H3": {16387, 10800},
		"H4": {16388, 14400}, "H6": {16390, 21600}, "H8": {16392, 28800},
		"H12": {16396, 43200}, "D1": {16408, 86400}, "W1": {32769, 604800},
		"MN1": {49153, 2592000},
	}
	for name, want := range cases {
		value, seconds, err := timeframeValue(name)
		if err != nil {
			t.Fatalf("%s rejected: %v", name, err)
		}
		if value != want.value || seconds != want.seconds {
			t.Fatalf("%s = (%d,%d), want (%d,%d)", name, value, seconds, want.value, want.seconds)
		}
	}
	if _, _, err := timeframeValue("M7"); err == nil {
		t.Fatal("unknown timeframe M7 was accepted")
	}
}
