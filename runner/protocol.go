package main

type brainErrorCode string

const (
	brainErrorMachineOffline brainErrorCode = "machine_offline"
	brainErrorCLIMissing     brainErrorCode = "cli_missing"
	brainErrorCLINotLoggedIn brainErrorCode = "cli_not_logged_in"
	brainErrorPlanLimit      brainErrorCode = "plan_limit"
	brainErrorSessionLost    brainErrorCode = "session_lost"
	brainErrorTimeout        brainErrorCode = "timeout"
	brainErrorCrashed        brainErrorCode = "crashed"
	brainErrorCanceled       brainErrorCode = "canceled"
	brainErrorProtocol       brainErrorCode = "protocol"
	brainErrorEmptyReply     brainErrorCode = "empty_reply"
	brainErrorUnknown        brainErrorCode = "unknown"
)
