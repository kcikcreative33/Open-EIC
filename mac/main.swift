// Open EIC for macOS: a native window around the planner. It starts the
// bundled Node server (Contents/Resources/node + app/server.js), keeps the
// projects in ~/Library/Application Support/Open EIC, and shows the editor
// in a WKWebView with the Mac's own print, save and open panels. Quitting
// the app stops the server, and with it the phone view on the network.
import AppKit
import WebKit

let appName = "Open EIC"

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate,
                         WKScriptMessageHandler, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var port = 8640
    var lanURL: String?
    var quitting = false

    var resources: URL { Bundle.main.resourceURL! }
    var dataDir: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(appName, isDirectory: true)
    }

    // ---- start ----------------------------------------------------------
    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        buildWindow()
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        port = freePort(from: 8640)
        startServer()
        waitForServer(tries: 0)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) { quitting = true; stopServer() }

    func freePort(from start: Int) -> Int {
        for p in start..<(start + 40) where !portInUse(p) { return p }
        return start
    }

    func portInUse(_ p: Int) -> Bool {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        defer { Darwin.close(s) }
        // as Node does: a port a quit server left in TIME_WAIT is still free
        var yes: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(p).bigEndian)
        addr.sin_addr.s_addr = inet_addr("0.0.0.0")
        let r = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        return r != 0
    }

    func startServer() {
        let node = resources.appendingPathComponent("node")
        let appDir = resources.appendingPathComponent("app")
        let p = Process()
        p.executableURL = node
        p.arguments = [appDir.appendingPathComponent("server.js").path]
        p.currentDirectoryURL = appDir
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        env["OFP_DATA"] = dataDir.path
        p.environment = env
        let logURL = dataDir.appendingPathComponent("server.log")
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        if let log = try? FileHandle(forWritingTo: logURL) { p.standardOutput = log; p.standardError = log }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self, self.server === proc, !self.quitting else { return }
                self.fail("The planner's server stopped (exit \(proc.terminationStatus)). See \(logURL.path).")
            }
        }
        do { try p.run(); server = p } catch { fail("Could not start the planner's server: \(error.localizedDescription)") }
    }

    func stopServer() {
        guard let p = server, p.isRunning else { return }
        server = nil
        p.terminate()
        p.waitUntilExit()
    }

    func waitForServer(tries: Int) {
        let url = URL(string: "http://127.0.0.1:\(port)/api/info")!
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                if let data, let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if let urls = info["urls"] as? [[String: Any]], let first = urls.first?["url"] as? String { self.lanURL = first }
                    self.web.load(URLRequest(url: URL(string: "http://localhost:\(self.port)/")!))
                } else if tries < 100 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.waitForServer(tries: tries + 1) }
                } else {
                    self.fail("The planner's server did not start. See \(self.dataDir.appendingPathComponent("server.log").path).")
                }
            }
        }.resume()
    }

    func fail(_ msg: String) {
        let a = NSAlert()
        a.messageText = appName
        a.informativeText = msg
        a.runModal()
    }

    // ---- window --------------------------------------------------------------
    func buildWindow() {
        let cfg = WKWebViewConfiguration()
        // window.print() in the page asks the app to print (WKWebView has no print of its own)
        let script = """
        window.print = function () { window.webkit.messageHandlers.eic.postMessage({ type: 'print' }); };
        """
        cfg.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController.add(self, name: "eic")
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        // print the strand colours, not just black and white
        if #available(macOS 13.3, *) { cfg.preferences.shouldPrintBackgrounds = true }
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.loadHTMLString("""
            <body style="background:#262626;color:#c0c0c0;font:13px -apple-system;display:flex;height:100vh;margin:0;align-items:center;justify-content:center">Starting Open EIC…</body>
            """, baseURL: nil)

        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let w = min(1500, screen.width * 0.92), h = min(980, screen.height * 0.92)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: w, height: h),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = appName
        window.contentView = web
        window.minSize = NSSize(width: 900, height: 560)
        window.setFrameAutosaveName("OpenEICMain")
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // ---- menu ------------------------------------------------------------------
    func buildMenu() {
        let main = NSMenu()
        func item(_ title: String, _ sel: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            return i
        }
        let appMenu = NSMenu()
        appMenu.addItem(item("About \(appName)", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Hide \(appName)", #selector(NSApplication.hide(_:)), "h"))
        appMenu.addItem(item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Quit \(appName)", #selector(NSApplication.terminate(_:)), "q"))

        let file = NSMenu(title: "File")
        file.addItem(item("Print / PDF…", #selector(printSheets), "p"))
        file.addItem(.separator())
        file.addItem(item("Show Projects Folder", #selector(showData), ""))

        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo", #selector(pageUndo), "z"))
        edit.addItem(item("Redo", #selector(pageRedo), "z", [.command, .shift]))
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
        edit.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))

        let view = NSMenu(title: "View")
        view.addItem(item("Reload", #selector(reload), "r"))
        view.addItem(item("Actual Size", #selector(zoomReset), "0"))
        view.addItem(item("Zoom In", #selector(zoomIn), "+"))
        view.addItem(item("Zoom Out", #selector(zoomOut), "-"))
        view.addItem(.separator())
        view.addItem(item("Open Phone View in Browser", #selector(openPhoneView), ""))
        view.addItem(item("Copy Phone View Link", #selector(copyPhoneLink), ""))

        let win = NSMenu(title: "Window")
        win.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
        win.addItem(item("Zoom", #selector(NSWindow.performZoom(_:)), ""))
        NSApp.windowsMenu = win

        for (title, menu) in [(appName, appMenu), ("File", file), ("Edit", edit), ("View", view), ("Window", win)] {
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            top.submenu = menu
            main.addItem(top)
        }
        NSApp.mainMenu = main
    }

    var phoneURL: String { "\(lanURL ?? "http://localhost:\(port)")/view" }
    @objc func openPhoneView() { NSWorkspace.shared.open(URL(string: phoneURL)!) }
    @objc func copyPhoneLink() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(phoneURL, forType: .string)
    }
    @objc func showData() { NSWorkspace.shared.activateFileViewerSelecting([dataDir.appendingPathComponent("projects")]) }
    @objc func reload() { web.reload() }
    // Undo and Redo go to the page: it undoes typing in a box, or the last change to the show.
    @objc func pageUndo() { web.evaluateJavaScript("window.eicEdit && window.eicEdit('undo')") }
    @objc func pageRedo() { web.evaluateJavaScript("window.eicEdit && window.eicEdit('redo')") }
    @objc func zoomReset() { web.pageZoom = 1 }
    @objc func zoomIn() { web.pageZoom = min(2, web.pageZoom + 0.1) }
    @objc func zoomOut() { web.pageZoom = max(0.5, web.pageZoom - 0.1) }

    // The page draws every sheet in its printed form on 'beforeprint'; the
    // Mac print panel then prints letter landscape (Save as PDF is in it).
    @objc func printSheets() {
        web.evaluateJavaScript("window.dispatchEvent(new Event('beforeprint')); true") { [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                let info = NSPrintInfo.shared.copy() as! NSPrintInfo
                info.orientation = .landscape
                info.paperSize = NSSize(width: 612, height: 792)
                info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
                info.horizontalPagination = .fit
                info.verticalPagination = .automatic
                info.isHorizontallyCentered = true
                info.isVerticallyCentered = false
                let op = self.web.printOperation(with: info)
                op.view?.frame = self.web.bounds
                op.showsPrintPanel = true
                op.showsProgressPanel = true
                op.runModal(for: self.window, delegate: self, didRun: #selector(self.printDone), contextInfo: nil)
            }
        }
    }
    @objc func printDone() { web.evaluateJavaScript("window.dispatchEvent(new Event('afterprint'))") }

    func userContentController(_ c: WKUserContentController, didReceive msg: WKScriptMessage) {
        if let body = msg.body as? [String: Any], body["type"] as? String == "print" { printSheets() }
    }

    // ---- navigation: links out go to the browser, blobs download -------------
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download); return }
        if let url = action.request.url, let host = url.host,
           !(host == "localhost" || host == "127.0.0.1"), url.scheme?.hasPrefix("http") == true {
            NSWorkspace.shared.open(url); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.beginSheetModal(for: window) { r in
            guard r == .OK, let url = panel.url else { completionHandler(nil); return }
            try? FileManager.default.removeItem(at: url)
            completionHandler(url)
        }
    }

    // window.open / target=_blank: open in the default browser
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.path == "/view", let lan = lanURL { NSWorkspace.shared.open(URL(string: "\(lan)/view")!) }
            else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    // ---- the page's alert / confirm / prompt / file picker -------------------
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = appName; a.informativeText = message
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = appName; a.informativeText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert(); a.messageText = appName; a.informativeText = prompt
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
