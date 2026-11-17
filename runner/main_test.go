package main

import (
	"encoding/json"
	"testing"
)

func TestA1HelloJSONUsesProtocolVersionTwo(t *testing.T) {
	info := executorInfo{Available: true, Version: stringPtr("2.1.323")}
	hello := helloFrame{Type: "hello", Token: "secret", ProtocolVersion: protocolVersion, OS: "darwin", Arch: "arm64", RunnerVersion: runnerVersion, Executors: helloExecutorsWire{Claude: info}}
	data, err := json.Marshal(hello)
	if err != nil {
		t.Fatal(err)
	}
	var values map[string]json.RawMessage
	if err := json.Unmarshal(data, &values); err != nil {
		t.Fatal(err)
	}
	if _, ok := values["version"]; ok {
		t.Fatalf("A1: v1 version field must not be sent: %s", data)
	}
	var version int
	if err := json.Unmarshal(values["protocolVersion"], &version); err != nil || version != 2 {
		t.Fatalf("A1: expected protocolVersion 2: %s", data)
	}
}
