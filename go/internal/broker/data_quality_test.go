package broker

import (
	"testing"

	"github.com/mt-use/mtused/internal/protocol"
)

func TestQuoteCandleQualityBlocksInconsistentData(t *testing.T) {
	quote := protocol.Tick{Bid: 3733.23, Ask: 3733.61, SpreadPrice: 0.38}
	m1 := []protocol.Candle{{Close: 3755.12}}
	m5 := []protocol.Candle{{Close: 3755.12}}
	quality := quoteCandleQuality("XAUUSD", quote, m1, m5)
	if quality.OK || quality.Reason != "quote_candle_inconsistent" {
		t.Fatalf("expected blocked quality, got %+v", quality)
	}
}

func TestCalcServerOffset(t *testing.T) {
	now := int64(1796922748)
	latest := int64(1796929920)
	if got := calcServerOffset(now, latest); got != 7200 {
		t.Fatalf("expected 7200, got %d", got)
	}
}

func TestFillingForAction(t *testing.T) {
	if fillingForAction(5) != 2 {
		t.Fatal("pending orders must use ORDER_FILLING_RETURN")
	}
	if fillingForAction(3) != 0 {
		t.Fatal("market deals must use ORDER_FILLING_FOK")
	}
}

func TestMergeTickPreservesAskOnPartialTick(t *testing.T) {
	previous := protocol.Tick{Symbol: "EURUSD", Digits: 5, Bid: 1.07700, Ask: 1.07704}
	next := protocol.Tick{Symbol: "EURUSD", Digits: 5, Bid: 1.07695, Ask: 0}
	merged := mergeTick(previous, next)
	if merged.Ask != previous.Ask || merged.Spread != 9 {
		t.Fatalf("expected preserved ask and recalculated spread, got %+v", merged)
	}
}

func TestCancelTradeRequestEchoesLiveOrder(t *testing.T) {
	order := protocol.Order{Ticket: 188458713, Symbol: "XAUUSD", Type: 2, PriceOpen: 3708.20, SL: 3705.80, TP: 3714.70, VolumeCurrent: 0.10, Comment: "M1 fractal buy limit"}
	req := cancelTradeRequest(order)
	if req.Action != 8 || req.Order != order.Ticket || req.Type != 2 || req.Volume != 0.10 || req.Price != 3708.20 || req.SL != 3705.80 || req.TP != 3714.70 || req.Filling != 2 {
		t.Fatalf("cancel request must echo live order fields, got %+v", req)
	}
	if fillingForAction(8) != 2 || fillingForAction(7) != 2 {
		t.Fatal("pending modify/remove must use ORDER_FILLING_RETURN")
	}
}
