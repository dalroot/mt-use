package broker

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func TestFetchTerminalPageFallsBackAfterProxyEOF(t *testing.T) {
	clients := []*http.Client{
		{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("unexpected EOF")
		})},
		{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.Header.Get("Accept") == "" {
				t.Fatal("Accept header missing")
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader("terminal")),
				Header:     make(http.Header),
				Request:    request,
			}, nil
		})},
	}

	response, err := fetchTerminalPage(context.Background(), "https://example.invalid/terminal", clients)
	if err != nil {
		t.Fatalf("fetchTerminalPage returned error: %v", err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != "terminal" {
		t.Fatalf("unexpected body %q", body)
	}
}

func TestFetchTerminalPageRetriesFlakyProxy(t *testing.T) {
	attempts := 0
	clients := []*http.Client{
		{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			attempts++
			if attempts < 3 {
				return nil, errors.New("tls: first record does not look like a TLS handshake")
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader("terminal")),
				Header:     make(http.Header),
				Request:    request,
			}, nil
		})},
	}
	response, err := fetchTerminalPage(context.Background(), "https://example.invalid/terminal", clients)
	if err != nil {
		t.Fatalf("fetchTerminalPage returned error after retries: %v", err)
	}
	defer response.Body.Close()
	if attempts != 3 {
		t.Fatalf("attempts = %d, want 3", attempts)
	}
}
