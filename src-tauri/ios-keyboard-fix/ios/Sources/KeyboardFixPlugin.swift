import AuthenticationServices
import SwiftRs
import Tauri
import UIKit
import WebKit

private class NoInputAccessoryView: UIView {
    override var inputAccessoryView: UIView? { nil }
}

extension WKWebView {
    func hideInputAccessoryView() {
        guard let target = findContentView(in: self) else { return }

        let baseClassName = String(describing: type(of: target))
        let noAccessoryClassName = "\(baseClassName)_NoInputAccessory"

        var patchedClass: AnyClass? = NSClassFromString(noAccessoryClassName)
        if patchedClass == nil {
            guard let targetClass = object_getClass(target),
                let nameCString = noAccessoryClassName.cString(using: .utf8),
                let allocatedClass = objc_allocateClassPair(targetClass, nameCString, 0)
            else {
                return
            }
            if let method = class_getInstanceMethod(
                NoInputAccessoryView.self,
                #selector(getter: NoInputAccessoryView.inputAccessoryView)
            ) {
                class_addMethod(
                    allocatedClass,
                    #selector(getter: UIResponder.inputAccessoryView),
                    method_getImplementation(method),
                    method_getTypeEncoding(method)
                )
            }
            objc_registerClassPair(allocatedClass)
            patchedClass = allocatedClass
        }

        if let patchedClass = patchedClass {
            object_setClass(target, patchedClass)
        }
    }

    private func findContentView(in view: UIView) -> UIView? {
        if String(describing: type(of: view)).hasPrefix("WKContent") {
            return view
        }
        for subview in view.subviews {
            if let found = findContentView(in: subview) {
                return found
            }
        }
        return nil
    }
}

class KeyboardFixPlugin: Plugin, WKScriptMessageHandler, ASWebAuthenticationPresentationContextProviding {
    private var keyboardObserver: NSObjectProtocol?
    private weak var patchedWebView: WKWebView?
    private var authSession: ASWebAuthenticationSession?
    private weak var googleOAuthController: UINavigationController?

    @objc public override func load(webview: WKWebView) {
        patchedWebView = webview
        webview.configuration.userContentController.removeScriptMessageHandler(forName: "freeGrindFacebookOAuth")
        webview.configuration.userContentController.add(self, name: "freeGrindFacebookOAuth")
        webview.configuration.userContentController.removeScriptMessageHandler(forName: "freeGrindGoogleOAuth")
        webview.configuration.userContentController.add(self, name: "freeGrindGoogleOAuth")

        keyboardObserver = NotificationCenter.default.addObserver(
            forName: UIResponder.keyboardWillShowNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.patchedWebView?.hideInputAccessoryView()
        }

        DispatchQueue.main.async { [weak self] in
            self?.patchedWebView?.hideInputAccessoryView()
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return patchedWebView?.window ?? UIWindow()
    }

    public func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        if message.name == "freeGrindFacebookOAuth" {
            DispatchQueue.main.async { [weak self] in
                self?.startFacebookOAuth()
            }
            return
        }

        if message.name == "freeGrindGoogleOAuth" {
            guard let body = message.body as? [String: Any],
                  let urlString = body["url"] as? String,
                  let nonce = body["nonce"] as? String,
                  let resultPath = body["resultPath"] as? String,
                  let initScript = body["initScript"] as? String,
                  !urlString.isEmpty,
                  !nonce.isEmpty,
                  !resultPath.isEmpty,
                  !initScript.isEmpty
            else {
                DispatchQueue.main.async { [weak self] in
                    self?.dispatchGoogleOAuthResult(
                        accessToken: nil,
                        error: "Invalid Google OAuth request"
                    )
                }
                return
            }
            let userAgent = body["userAgent"] as? String
            DispatchQueue.main.async { [weak self] in
                self?.startGoogleOAuth(
                    urlString: urlString,
                    nonce: nonce,
                    resultPath: resultPath,
                    initScript: initScript,
                    userAgent: userAgent
                )
            }
        }
    }

    private func topPresentingViewController() -> UIViewController? {
        var current = patchedWebView?.window?.rootViewController
        while let presented = current?.presentedViewController {
            current = presented
        }
        return current
    }

    private func startGoogleOAuth(
        urlString: String,
        nonce: String,
        resultPath: String,
        initScript: String,
        userAgent: String?
    ) {
        if let existing = googleOAuthController {
            existing.dismiss(animated: false)
            googleOAuthController = nil
        }

        guard let url = URL(string: urlString),
              let presenter = topPresentingViewController()
        else {
            dispatchGoogleOAuthResult(
                accessToken: nil,
                error: "Unable to open Google sign-in sheet"
            )
            return
        }

        let sheet = GoogleOAuthSheetController(
            startURL: url,
            nonce: nonce,
            resultPath: resultPath,
            initScript: initScript,
            userAgent: userAgent
        ) { [weak self] accessToken, error in
            DispatchQueue.main.async {
                self?.googleOAuthController = nil
                self?.dispatchGoogleOAuthResult(accessToken: accessToken, error: error)
            }
        }

        let nav = UINavigationController(rootViewController: sheet)
        nav.modalPresentationStyle = .pageSheet
        nav.presentationController?.delegate = sheet
        googleOAuthController = nav
        presenter.present(nav, animated: true)
    }

    private func startFacebookOAuth() {
        authSession?.cancel()
        authSession = nil

        let oauthURLString =
            "https://m.facebook.com/v16.0/dialog/oauth?"
            + "client_id=1273378622718674"
            + "&redirect_uri=fb1273378622718674://authorize/"
            + "&response_type=token,signed_request,graph_domain"
            + "&scope=public_profile,email"
            + "&auth_type=rerequest"

        guard let url = URL(string: oauthURLString) else {
            dispatchFacebookOAuthResult(token: nil, error: "Invalid Facebook OAuth URL")
            return
        }

        let session = ASWebAuthenticationSession(
            url: url,
            callbackURLScheme: "fb1273378622718674"
        ) { [weak self] callbackURL, error in
            DispatchQueue.main.async {
                self?.authSession = nil
                if let callbackURL = callbackURL {
                    if let token = self?.extractParam(from: callbackURL, key: "access_token") {
                        self?.dispatchFacebookOAuthResult(token: token, error: nil)
                        return
                    }
                    if let err = self?.extractParam(from: callbackURL, key: "error_description")
                        ?? self?.extractParam(from: callbackURL, key: "error")
                    {
                        self?.dispatchFacebookOAuthResult(token: nil, error: err)
                        return
                    }
                    self?.dispatchFacebookOAuthResult(
                        token: nil,
                        error: "Missing access_token in Facebook callback"
                    )
                    return
                }

                let nsError = error as NSError?
                if nsError?.domain == ASWebAuthenticationSessionErrorDomain,
                   nsError?.code == ASWebAuthenticationSessionError.canceledLogin.rawValue
                {
                    self?.dispatchFacebookOAuthResult(token: nil, error: "Facebook login cancelled")
                } else {
                    self?.dispatchFacebookOAuthResult(
                        token: nil,
                        error: error?.localizedDescription ?? "Facebook login failed"
                    )
                }
            }
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false
        authSession = session

        if !session.start() {
            authSession = nil
            dispatchFacebookOAuthResult(token: nil, error: "Failed to start Facebook login session")
        }
    }

    private func extractParam(from url: URL, key: String) -> String? {
        if let fragment = url.fragment,
           let items = URLComponents(string: "https://dummy?\(fragment)")?.queryItems,
           let value = items.first(where: { $0.name == key })?.value,
           !value.isEmpty
        {
            return value
        }
        if let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
           let value = items.first(where: { $0.name == key })?.value,
           !value.isEmpty
        {
            return value
        }
        return nil
    }

    private func dispatchFacebookOAuthResult(token: String?, error: String?) {
        var payload: [String: String] = [:]
        if let token = token { payload["token"] = token }
        if let error = error { payload["error"] = error }
        dispatchOAuthEvent(name: "fg:facebook-oauth", payload: payload)
    }

    private func dispatchGoogleOAuthResult(accessToken: String?, error: String?) {
        var payload: [String: String] = [:]
        if let accessToken = accessToken { payload["accessToken"] = accessToken }
        if let error = error { payload["error"] = error }
        dispatchOAuthEvent(name: "fg:google-oauth", payload: payload)
    }

    private func dispatchOAuthEvent(name: String, payload: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }
        let js = "window.dispatchEvent(new CustomEvent('\(name)', { detail: \(json) }));"
        patchedWebView?.evaluateJavaScript(js, completionHandler: nil)
    }

    deinit {
        if let keyboardObserver = keyboardObserver {
            NotificationCenter.default.removeObserver(keyboardObserver)
        }
        authSession?.cancel()
    }
}

private final class GoogleOAuthSheetController: UIViewController,
    WKNavigationDelegate,
    WKUIDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private let startURL: URL
    private let nonce: String
    private let resultPath: String
    private let initScript: String
    private let userAgent: String?
    private let completion: (String?, String?) -> Void
    private var settled = false
    private var webView: WKWebView?

    init(
        startURL: URL,
        nonce: String,
        resultPath: String,
        initScript: String,
        userAgent: String?,
        completion: @escaping (String?, String?) -> Void
    ) {
        self.startURL = startURL
        self.nonce = nonce
        self.resultPath = resultPath
        self.initScript = initScript
        self.userAgent = userAgent
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Continue with Google"
        view.backgroundColor = UIColor(red: 0.06, green: 0.07, blue: 0.08, alpha: 1.0)
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(handleCancel)
        )

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.userContentController.addUserScript(
            WKUserScript(
                source: initScript,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: false
            )
        )

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        if let ua = userAgent, !ua.isEmpty {
            webView.customUserAgent = ua
        }
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        self.webView = webView
        webView.load(URLRequest(url: startURL))
    }

    @objc private func handleCancel() {
        finish(accessToken: nil, error: "Google login cancelled", dismissSheet: true)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(accessToken: nil, error: "Google login cancelled", dismissSheet: false)
    }

    private func finish(accessToken: String?, error: String?, dismissSheet: Bool) {
        guard !settled else { return }
        settled = true
        webView?.stopLoading()
        if dismissSheet {
            dismiss(animated: true) { [completion] in
                completion(accessToken, error)
            }
        } else {
            completion(accessToken, error)
        }
    }

    private func isAllowedTarget(_ url: URL) -> Bool {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "about" {
            return true
        }
        guard scheme == "https" else {
            return false
        }
        let host = (url.host ?? "").lowercased()
        return host != "localhost"
            && host != "tauri.localhost"
            && !host.hasSuffix(".localhost")
            && host != "127.0.0.1"
            && host != "::1"
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        if url.host?.lowercased() == "web.grindr.com", url.path == resultPath {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let returnedNonce = items.first(where: { $0.name == "nonce" })?.value ?? ""
            if returnedNonce == nonce {
                if let token = items.first(where: { $0.name == "token" })?.value, !token.isEmpty {
                    decisionHandler(.cancel)
                    finish(accessToken: token, error: nil, dismissSheet: true)
                    return
                }
                let err = items.first(where: { $0.name == "error" })?.value
                decisionHandler(.cancel)
                finish(
                    accessToken: nil,
                    error: (err?.isEmpty == false) ? err : "Google login failed",
                    dismissSheet: true
                )
                return
            }
            decisionHandler(.cancel)
            return
        }

        decisionHandler(isAllowedTarget(url) ? .allow : .cancel)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url, isAllowedTarget(url) {
            webView.load(navigationAction.request)
        }
        return nil
    }
}

@_cdecl("init_plugin_ios_keyboard_fix")
func initPlugin() -> Plugin {
    return KeyboardFixPlugin()
}
