package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const appName = "灵途快剪"

var dashboardClient = &http.Client{
	Transport: &http.Transport{},
	Timeout:   500 * time.Millisecond,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func main() {
	project := flag.String("project", "", "指定快剪项目目录")
	reselect := flag.Bool("choose-project", false, "重新选择快剪项目目录")
	noBrowser := flag.Bool("no-browser", false, "打印面板地址")
	flag.Parse()

	if err := launch(*project, *reselect, *noBrowser); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if !*noBrowser {
			showError(err.Error())
		}
		os.Exit(1)
	}
}

func launch(project string, reselect, noBrowser bool) error {
	root, err := selectProject(project, reselect, !noBrowser)
	if err != nil || root == "" {
		return err
	}

	port := os.Getenv("WORKFLOW_DASHBOARD_PORT")
	if port == "" {
		port = "4318"
	}
	number, err := strconv.ParseUint(port, 10, 16)
	if err != nil || number == 0 {
		return errors.New("面板端口无效，请检查 WORKFLOW_DASHBOARD_PORT。")
	}
	address := fmt.Sprintf("http://127.0.0.1:%d", number)
	if err := ensureDashboard(root, address, uint16(number)); err != nil {
		return err
	}
	if noBrowser {
		fmt.Println(address)
		return nil
	}
	if err := openBrowser(address); err != nil {
		return fmt.Errorf("无法打开默认浏览器。可手动访问 %s。", address)
	}
	return nil
}

func selectProject(project string, reselect, interactive bool) (string, error) {
	if project != "" {
		if root := projectDirectory(project); root != "" {
			return root, nil
		}
		return "", errors.New("指定目录缺少快剪项目文件。请选择包含 web 文件夹的项目根目录。")
	}

	configDir, _ := os.UserConfigDir()
	preference := filepath.Join(configDir, "QuickCut", "project.txt")
	if !reselect {
		executable, _ := os.Executable()
		if root := nearbyProject(executable); root != "" {
			return root, nil
		}
		if configDir != "" {
			if saved, err := os.ReadFile(preference); err == nil {
				if root := projectDirectory(string(saved)); root != "" {
					return root, nil
				}
			}
		}
	}
	if !interactive {
		return "", errors.New("找不到快剪项目。请通过 --project 指定项目目录。")
	}

	for {
		chosen, err := chooseProject()
		if err != nil {
			return "", errors.New("无法打开项目目录选择器。")
		}
		if chosen == "" {
			return "", nil
		}
		if root := projectDirectory(chosen); root != "" {
			if configDir != "" && os.MkdirAll(filepath.Dir(preference), 0700) == nil {
				_ = os.WriteFile(preference, []byte(root), 0600)
			}
			return root, nil
		}
		showError("目录中没有找到快剪。请选择包含 web 文件夹的项目根目录。")
	}
}

func nearbyProject(executable string) string {
	if executable == "" {
		return ""
	}
	for dir := filepath.Dir(executable); dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		if root := projectDirectory(dir); root != "" {
			return root
		}
	}
	return ""
}

func projectDirectory(path string) string {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return ""
	}
	root, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return ""
	}
	for _, file := range []string{"web/package.json", "web/scripts/dashboard.mjs", "web/dashboard/index.html"} {
		info, err := os.Stat(filepath.Join(root, file))
		if err != nil || !info.Mode().IsRegular() {
			return ""
		}
	}
	return root
}

func dashboardReady(address, project string) bool {
	request, err := http.NewRequest(http.MethodGet, address+"/api/launcher-ready", nil)
	if err != nil {
		return false
	}
	request.Header.Set("X-QuickCut-Project", project)
	response, err := dashboardClient.Do(request)
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusNoContent
}

func ensureDashboard(root, address string, port uint16) error {
	identity := filepath.ToSlash(root)
	if runtime.GOOS == "windows" {
		identity = strings.ToLower(identity)
	}
	project := fmt.Sprintf("%x", sha256.Sum256([]byte(identity)))
	if dashboardReady(address, project) {
		return nil
	}

	endpoint := fmt.Sprintf("127.0.0.1:%d", port)
	if connection, err := net.DialTimeout("tcp4", endpoint, 300*time.Millisecond); err == nil {
		connection.Close()
		if waitForDashboard(address, project, 2*time.Second, nil) {
			return nil
		}
		return fmt.Errorf("端口 %d 已被其他服务或项目占用。请先关闭占用该端口的程序。", port)
	}

	preparePath()
	node, err := exec.LookPath("node")
	if err != nil {
		return errors.New("找不到 Node.js。请安装 Node.js 22.13 或更高版本，然后重新启动快剪。")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	version := exec.CommandContext(ctx, node, "-e", "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)")
	configureChild(version, false)
	if version.Run() != nil {
		return errors.New("无法使用当前 Node.js。请安装 Node.js 22.13 或更高版本。")
	}

	if _, err := os.Stat(filepath.Join(root, "web/node_modules/openfilm/package.json")); err != nil {
		return errors.New("项目依赖尚未安装。请在项目目录的终端运行 npm --prefix web ci，再重新启动快剪。")
	}
	logDir := filepath.Join(root, ".workflow")
	if err := os.MkdirAll(logDir, 0700); err != nil {
		return errors.New("无法写入项目的 .workflow 目录。请确认项目文件夹可写。")
	}
	log, err := os.OpenFile(filepath.Join(logDir, "dashboard.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return errors.New("无法写入 .workflow/dashboard.log。请确认项目文件夹可写。")
	}
	defer log.Close()

	child := exec.Command(node, filepath.Join(root, "web", "scripts", "dashboard.mjs"))
	child.Dir = root
	child.Env = append(os.Environ(), fmt.Sprintf("WORKFLOW_DASHBOARD_PORT=%d", port))
	child.Stdout, child.Stderr = log, log
	configureChild(child, true)
	if err := child.Start(); err != nil {
		return errors.New("无法运行任务面板。请检查 Node.js 安装和项目目录权限。")
	}

	exited := make(chan struct{})
	go func() {
		_ = child.Wait()
		close(exited)
	}()
	if waitForDashboard(address, project, 20*time.Second, exited) {
		return nil
	}
	return errors.New("任务面板未能启动。请查看项目中的 .workflow/dashboard.log。")
}

func waitForDashboard(address, project string, timeout time.Duration, exited <-chan struct{}) bool {
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	poll := time.NewTicker(150 * time.Millisecond)
	defer poll.Stop()
	for {
		if dashboardReady(address, project) {
			return true
		}
		select {
		case <-poll.C:
		case <-exited:
			// A simultaneous launch may have won the port.
			return waitForDashboard(address, project, time.Second, nil)
		case <-deadline.C:
			return false
		}
	}
}
