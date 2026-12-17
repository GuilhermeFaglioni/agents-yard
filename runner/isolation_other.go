//go:build !linux

package main

import (
	"fmt"
	"os/exec"
)

type isolator struct {
	cfg     isolationConfig
	home    string
	cgroups *cgroupManager
}

type turnIsolation struct {
	UID, GID, OrgGID int
	Home, TmpDir     string
	Leaf             string
}

var errIsolationLinuxOnly = fmt.Errorf("RUNNER_ISOLATION=linux só funciona no Linux")

func newIsolator(isolationConfig, string) (*isolator, error) { return nil, errIsolationLinuxOnly }

func (iso *isolator) prepareTurn(string, string, []string, []string) (*turnIsolation, error) {
	return nil, errIsolationLinuxOnly
}

func (iso *isolator) migrate() error                     { return errIsolationLinuxOnly }
func (t *turnIsolation) grant(...string) error           { return errIsolationLinuxOnly }
func (t *turnIsolation) grantTree(string) error          { return errIsolationLinuxOnly }
func (t *turnIsolation) apply(*exec.Cmd) (func(), error) { return nil, errIsolationLinuxOnly }
func (t *turnIsolation) finish()                         {}
