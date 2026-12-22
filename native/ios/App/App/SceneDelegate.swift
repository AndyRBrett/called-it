import UIKit
import Capacitor
#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var bridge: CAPBridgeViewController?
    private var pendingLink: URL?
    private var linkObserver: NSObjectProtocol?
    private var appearObserver: NSObjectProtocol?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // An invite link (https://andyrbrett.github.io/called-it/?join=…) that
        // opens the app arrives here. Capacitor only announces it, so the web
        // view is pointed at it below (AppLink). Registered before
        // SceneDelegateProxy so a cold-start link, which the proxy holds until
        // the bridge's view appears, is caught too.
        linkObserver = NotificationCenter.default.addObserver(
            forName: .capacitorSceneOpenUniversalLink, object: scene, queue: .main
        ) { [weak self] note in
            guard let url = note.userInfo?["url"] as? URL else { return }
            self?.openLink(url)
        }

        window = UIWindow(windowScene: windowScene)
        // The age check runs before the web app is created, so an account Apple
        // says is under 18 never loads it (docs/APP-STORE-PLAN.md, "Age checks").
        // A link that opened the app waits in SceneDelegateProxy until the
        // bridge's view appears, so nothing is lost while the check runs.
        window?.rootViewController = AgeGateViewController { [weak self] in
            let bridge = CalledItBridgeViewController()
            self?.bridge = bridge
            self?.window?.rootViewController = bridge
            self?.loadPendingLinkWhenReady()
        }
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    /// Loads an invite link in the web view, or keeps it until the age check
    /// has let the web app open. Any other address is ignored.
    private func openLink(_ url: URL) {
        guard let page = AppLink.page(for: url) else { return }
        if let web = bridge?.webView {
            web.load(URLRequest(url: page))
        } else {
            pendingLink = page
        }
    }

    /// A link that came in while the age screen was up (the app already
    /// running) loads once the bridge's view has appeared.
    private func loadPendingLinkWhenReady() {
        guard pendingLink != nil, appearObserver == nil else { return }
        appearObserver = NotificationCenter.default.addObserver(
            forName: .capacitorViewDidAppear, object: nil, queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            if let appearObserver = self.appearObserver {
                NotificationCenter.default.removeObserver(appearObserver)
                self.appearObserver = nil
            }
            if let page = self.pendingLink, let web = self.bridge?.webView {
                self.pendingLink = nil
                web.load(URLRequest(url: page))
            }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// MARK: - Invite links
//
// The App ID has Associated Domains, App.entitlements claims
// applinks:andyrbrett.github.io, and that site's
// /.well-known/apple-app-site-association (docs/redirect-stub/) lists only
// the app's own invite addresses: /called-it/ (and the old /ufc-dashboard/)
// with ?join= or ?ref=. Nothing else on andyrbrett.github.io (the D&D app
// included) opens this app.

enum AppLink {
    static let host = "andyrbrett.github.io"

    /// The page to load for a link that opened the app: the same address on
    /// /called-it/ (an old /ufc-dashboard/ link moved there, as the site's own
    /// forwarding page does), or nil for anything that isn't the app's.
    static func page(for url: URL) -> URL? {
        guard url.scheme?.lowercased() == "https",
              url.host?.lowercased() == host,
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        var path = parts.path
        if path == "/ufc-dashboard" {
            path = "/called-it/"
        } else if path.hasPrefix("/ufc-dashboard/") {
            path = "/called-it/" + path.dropFirst("/ufc-dashboard/".count)
        }
        if path == "/called-it" { path = "/called-it/" }
        parts.scheme = "https"
        parts.host = host
        parts.port = nil
        parts.user = nil
        parts.password = nil
        parts.path = path
        // Checked after resolving "..", so /called-it/../ can't leave the app.
        guard let page = parts.url,
              page.standardized.path == "/called-it" || page.standardized.path.hasPrefix("/called-it/")
        else { return nil }
        return page
    }
}

// MARK: - Age check (18+)
//
// Texas SB 2420 (now), California AB 1043, Utah SB 142 and Louisiana HB 977
// (2027) have the App Store share an age range with apps, and the app act on
// it. Called It! is for adults, so it fails closed: only two answers open
// the app without an age range.
//   - Apple says plainly that the law doesn't apply here
//     (isEligibleForAgeFeatures returns false), or the phone runs iOS before
//     26.2, which has no way to ask: the app opens as before. (Sign-up still
//     has its own 18+ box.)
//   - 18 or over: the app opens.
//   - Under 18: an "adults only" screen, and the web app is never loaded.
//   - Anything else is unconfirmed: the person declines to share or declines
//     Apple's age-sharing setup, Apple can't answer (notAvailable,
//     invalidRequest, a network failure), the eligibility question itself
//     fails, or an error this code doesn't know. They get a screen asking
//     them to share, with Try again, and the app doesn't open.
// Nothing is stored or sent anywhere: the answer is read, used and dropped
// (Texas asks apps to delete it once the check is done).

enum AgeVerdict {
    case allowed
    case minor
    case unconfirmed
}

enum AgeCheck {
    @MainActor
    static func run(in viewController: UIViewController) async -> AgeVerdict {
        #if canImport(DeclaredAgeRange)
        if #available(iOS 26.2, *) {
            return await declaredAgeRange(in: viewController)
        }
        #endif
        return .allowed
    }

    #if canImport(DeclaredAgeRange)
    @available(iOS 26.2, *)
    @MainActor
    private static func declaredAgeRange(in viewController: UIViewController) async -> AgeVerdict {
        let service = AgeRangeService.shared
        // Apple answers true only where a law asks for the check, so nobody
        // anywhere else is asked anything. Only a plain false skips the check:
        // if the question fails, the app asks for the age range instead of
        // guessing that the law doesn't apply.
        if let eligible = try? await service.isEligibleForAgeFeatures, !eligible {
            return .allowed
        }
        do {
            let response = try await service.requestAgeRange(ageGates: 18, nil, nil, in: viewController)
            guard case let .sharing(range) = response else { return .unconfirmed }
            // No lower bound means under the first gate (18). Apple may swap in
            // its own gates where a law sets them, so check the number too.
            if let lower = range.lowerBound, lower >= 18 { return .allowed }
            return .minor
        } catch {
            // Every error leaves adulthood unconfirmed, so it gets Try again,
            // never the app: Apple couldn't answer (notAvailable,
            // invalidRequest), the person declined Apple's age-sharing setup
            // (iOS 27), a network failure, an account that can't share, or
            // anything else.
            return .unconfirmed
        }
    }
    #endif
}

final class AgeGateViewController: UIViewController {
    private let onAllowed: () -> Void
    private var started = false
    private let notice = UIStackView()

    init(onAllowed: @escaping () -> Void) {
        self.onAllowed = onAllowed
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("AgeGateViewController is created in code")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        // The launch screen's image, so the check reads as the app starting up.
        let splash = UIImageView(image: UIImage(named: "Splash"))
        splash.contentMode = .scaleAspectFill
        splash.frame = view.bounds
        splash.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(splash)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Apple's age sheet needs a view controller on screen to present from.
        guard !started else { return }
        started = true
        check()
    }

    private func check() {
        Task { @MainActor in
            switch await AgeCheck.run(in: self) {
            case .allowed:
                onAllowed()
            case .minor:
                showNotice(
                    title: "Called It! is for adults",
                    body: "This app is for people 18 and over. Your Apple Account's age settings say you're under 18, so it won't open.",
                    retry: false)
            case .unconfirmed:
                showNotice(
                    title: "Confirm you're 18 or over",
                    body: "Called It! is for adults. To open it, share your age range when Apple asks. Apple shares only whether you're 18 or over, never your birthday, and the app keeps nothing.",
                    retry: true)
            }
        }
    }

    private func showNotice(title: String, body: String, retry: Bool) {
        notice.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if notice.superview == nil {
            let panel = UIView()
            panel.backgroundColor = .systemBackground
            panel.frame = view.bounds
            panel.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(panel)

            notice.axis = .vertical
            notice.spacing = 16
            notice.alignment = .fill
            notice.translatesAutoresizingMaskIntoConstraints = false
            panel.addSubview(notice)
            NSLayoutConstraint.activate([
                notice.centerYAnchor.constraint(equalTo: panel.safeAreaLayoutGuide.centerYAnchor),
                notice.leadingAnchor.constraint(equalTo: panel.safeAreaLayoutGuide.leadingAnchor, constant: 32),
                notice.trailingAnchor.constraint(equalTo: panel.safeAreaLayoutGuide.trailingAnchor, constant: -32),
            ])
        }

        let heading = UILabel()
        heading.text = title
        heading.font = .preferredFont(forTextStyle: .title2)
        heading.adjustsFontForContentSizeCategory = true
        heading.textColor = .label
        heading.textAlignment = .center
        heading.numberOfLines = 0
        heading.accessibilityTraits = .header
        notice.addArrangedSubview(heading)

        let text = UILabel()
        text.text = body
        text.font = .preferredFont(forTextStyle: .body)
        text.adjustsFontForContentSizeCategory = true
        text.textColor = .secondaryLabel
        text.textAlignment = .center
        text.numberOfLines = 0
        notice.addArrangedSubview(text)

        if retry {
            let button = UIButton(type: .system)
            button.setTitle("Try again", for: .normal)
            button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
            button.titleLabel?.adjustsFontForContentSizeCategory = true
            button.addAction(UIAction { [weak self] _ in self?.check() }, for: .touchUpInside)
            notice.addArrangedSubview(button)
        }
        UIAccessibility.post(notification: .screenChanged, argument: heading)
    }
}
