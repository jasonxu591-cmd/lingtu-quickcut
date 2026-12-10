package main

import (
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var messageBox = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
var shellExecute = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")

func preparePath() {}

func configureChild(command *exec.Cmd, background bool) {
	const createNoWindow = 0x08000000
	const createNewProcessGroup = 0x00000200
	flags := uint32(createNoWindow)
	if background {
		flags |= createNewProcessGroup
	}
	command.SysProcAttr = &syscall.SysProcAttr{CreationFlags: flags}
}

func chooseProject() (string, error) {
	powershell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	dialog := exec.Command(powershell, "-NoProfile", "-STA", "-Command", `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Select the QuickCut project folder containing web'
$dialog.ShowNewFolderButton = $false
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))
}
$dialog.Dispose()
`)
	configureChild(dialog, false)
	result, err := dialog.Output()
	if err != nil {
		return "", err
	}
	path, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(result)))
	return string(path), err
}

func showError(message string) {
	title, _ := syscall.UTF16PtrFromString(appName)
	body, _ := syscall.UTF16PtrFromString(message)
	_, _, _ = messageBox.Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), 0x00040010)
}

func openBrowser(address string) error {
	target, _ := syscall.UTF16PtrFromString(address)
	result, _, _ := shellExecute.Call(0, 0, uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if result <= 32 {
		return errors.New("无法打开浏览器")
	}
	return nil
}
