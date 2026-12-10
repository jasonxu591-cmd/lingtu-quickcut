package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

func preparePath() {
	home, _ := os.UserHomeDir()
	paths := []string{
		os.Getenv("PATH"), "/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin",
	}
	if home != "" {
		paths = append(paths, filepath.Join(home, ".local", "bin"), filepath.Join(home, ".volta", "bin"), filepath.Join(home, ".asdf", "shims"))
	}
	_ = os.Setenv("PATH", strings.Join(paths, ":"))
}

func configureChild(command *exec.Cmd, background bool) {
	if background {
		command.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	}
}

func chooseProject() (string, error) {
	result, err := exec.Command("/usr/bin/osascript", "-e", `
try
  return POSIX path of (choose folder with prompt "请选择灵途快剪项目根目录")
on error number -128
  return ""
end try`).Output()
	return strings.TrimSuffix(string(result), "\n"), err
}

func showError(message string) {
	_ = exec.Command("/usr/bin/osascript", "-e", `
on run argv
  display alert "灵途快剪" message (item 1 of argv) buttons {"好"} default button "好"
end run`, message).Run()
}

func openBrowser(address string) error {
	return exec.Command("/usr/bin/open", address).Run()
}
