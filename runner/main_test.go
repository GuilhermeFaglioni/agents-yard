package main

import (
	"encoding/json"
	"os"
	"testing"
)

func TestA1HelloJSONUsesProtocolVersionFourteenAndCodexExecutor(t *testing.T) {
	info := executorInfo{Available: true, Version: stringPtr("2.1.323")}
	codexInfo := executorInfo{Available: true, Version: stringPtr("0.179.0")}
	hello := helloFrame{Type: "hello", Token: "secret", ProtocolVersion: protocolVersion, OS: "darwin", Arch: "arm64", RunnerVersion: runnerVersion, Executors: helloExecutorsWire{Claude: info, Codex: codexInfo}}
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
	if err := json.Unmarshal(values["protocolVersion"], &version); err != nil || version != 14 {
		t.Fatalf("A1: expected protocolVersion 14: %s", data)
	}
	var executors map[string]json.RawMessage
	if err := json.Unmarshal(values["executors"], &executors); err != nil {
		t.Fatal(err)
	}
	var advertised struct {
		Available bool    `json:"available"`
		Version   *string `json:"version"`
	}
	if err := json.Unmarshal(executors["codex"], &advertised); err != nil || !advertised.Available || advertised.Version == nil || *advertised.Version != "0.179.0" {
		t.Fatalf("A1: hello must advertise Codex availability and version: %s", executors["codex"])
	}
}

func TestA1HelloDetectsClaudeVersionForExecutorAvailability(t *testing.T) {
	fake := t.TempDir() + "/claude"
	if err := os.WriteFile(fake, []byte("#!/bin/sh\nprintf '2.1.323\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	info := detectClaude(fake)
	if !info.Available || info.Version == nil || *info.Version != "2.1.323" {
		t.Fatalf("A1: hello should advertise detected CLI version: %+v", info)
	}
	missing := detectClaude(fake + "-missing")
	if missing.Available || missing.Version != nil {
		t.Fatalf("A1: missing CLI should advertise unavailable: %+v", missing)
	}
	codex := detectCodex(fake)
	if !codex.Available || codex.Version == nil || *codex.Version != "2.1.323" {
		t.Fatalf("A1: hello should detect Codex without inherited configuration: %+v", codex)
	}
}
