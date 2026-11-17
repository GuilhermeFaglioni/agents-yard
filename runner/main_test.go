package main

import (
	"encoding/json"
	"testing"
)

func TestFrameJSON(t *testing.T) {
	data := mustJSON(frame{Type:"hello", Version:1, ProtocolVersion:1})
	var decoded frame
	if err := json.Unmarshal(data, &decoded); err != nil { t.Fatal(err) }
	if decoded.Type != "hello" || decoded.ProtocolVersion != 1 { t.Fatalf("unexpected frame: %+v", decoded) }
}
