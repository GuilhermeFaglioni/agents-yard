package main

type brainErrorCode string

const (
	brainErrorMachineOffline         brainErrorCode = "machine_offline"
	brainErrorCLIMissing             brainErrorCode = "cli_missing"
	brainErrorCLINotLoggedIn         brainErrorCode = "cli_not_logged_in"
	brainErrorPlanLimit              brainErrorCode = "plan_limit"
	brainErrorSessionLost            brainErrorCode = "session_lost"
	brainErrorTimeout                brainErrorCode = "timeout"
	brainErrorCrashed                brainErrorCode = "crashed"
	brainErrorCanceled               brainErrorCode = "canceled"
	brainErrorProtocol               brainErrorCode = "protocol"
	brainErrorEmptyReply             brainErrorCode = "empty_reply"
	brainErrorCLIEnvConflict         brainErrorCode = "cli_env_conflict"
	brainErrorGitCredentialsRequired brainErrorCode = "git_credentials_required"
	brainErrorGitOperationFailed     brainErrorCode = "git_operation_failed"
	brainErrorInvalidRepoURL         brainErrorCode = "invalid_repo_url"
	brainErrorInvalidGitRequest      brainErrorCode = "invalid_git_request"
	brainErrorUnsafeGitPath          brainErrorCode = "unsafe_git_path"
	brainErrorProviderRejected       brainErrorCode = "provider_rejected"
	brainErrorUnknown                brainErrorCode = "unknown"
)
