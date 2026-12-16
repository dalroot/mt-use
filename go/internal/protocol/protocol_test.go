package protocol

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"
)

func TestFrameRoundTrip(t *testing.T) {
	cipher, err := NewCipher(InitialKey)
	if err != nil {
		t.Fatal(err)
	}
	encoded := EncodeFrameWithRandom(cipher, CmdPing, []byte{0, 1, 2, 3}, []byte{9, 8})
	frame := DecodeFrame(cipher, encoded)
	if frame == nil || frame.Cmd != CmdPing || !bytes.Equal(frame.Payload, []byte{1, 2, 3}) {
		t.Fatalf("unexpected frame: %#v", frame)
	}
}

func TestPayloadLayouts(t *testing.T) {
	login := LoginPayload(12345678, "secret", "competition2.fundednext.com", make([]byte, 16), nil, 0)
	if len(login) != 920 {
		t.Fatalf("login payload length = %d", len(login))
	}
	candles := CandlePayload("XAUUSD", 15, 100, 200)
	if len(candles) != 74 || binary.LittleEndian.Uint16(candles[64:]) != 15 {
		t.Fatalf("unexpected candle payload length/layout: %d", len(candles))
	}
}

func TestParseCandles(t *testing.T) {
	payload := make([]byte, 48)
	binary.LittleEndian.PutUint32(payload, 123)
	binary.LittleEndian.PutUint64(payload[4:], math.Float64bits(10))
	binary.LittleEndian.PutUint64(payload[12:], math.Float64bits(12))
	binary.LittleEndian.PutUint64(payload[20:], math.Float64bits(9))
	binary.LittleEndian.PutUint64(payload[28:], math.Float64bits(11))
	candles := ParseCandles(payload)
	if len(candles) != 1 || candles[0].Close != 11 {
		t.Fatalf("unexpected candles: %#v", candles)
	}
}

func TestRetcodeNameOrderChangedVsLocked(t *testing.T) {
	if RetcodeName(10023) != "ORDER_CHANGED" {
		t.Fatalf("10023 = %s, want ORDER_CHANGED", RetcodeName(10023))
	}
	if RetcodeName(10028) != "ORDER_LOCKED" {
		t.Fatalf("10028 = %s, want ORDER_LOCKED", RetcodeName(10028))
	}
}
