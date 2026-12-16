package agent

import (
	"os"
	"unsafe"

	"golang.org/x/sys/windows"
)

// processTree kills omp and all its descendants when the job handle closes,
// including when the OS closes it because pipa died. Killing omp alone
// leaves its children running on Windows.
type processTree struct {
	job windows.Handle
}

func newProcessTree() (*processTree, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		_ = windows.CloseHandle(job)
		return nil, err
	}
	return &processTree{job: job}, nil
}

// add opens p by PID because os.Process keeps its handle private. The PID
// cannot be reused yet: exec holds a handle until the SDK's Wait returns.
func (t *processTree) add(p *os.Process) error {
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(p.Pid))
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return windows.AssignProcessToJobObject(t.job, h)
}

func (t *processTree) close() {
	_ = windows.CloseHandle(t.job)
}
