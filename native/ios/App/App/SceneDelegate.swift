import UIKit
import Capacitor
#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        // The age check runs before the web app is created, so an account Apple
        // says is under 18 never loads it (docs/APP-STORE-PLAN.md, "Age checks").
        // A link that opened the app waits in SceneDelegateProxy until the
        // bridge's view appears, so nothing is lost while the check runs.
        window?.rootViewController = AgeGateViewController { [weak self] in
            self?.window?.rootViewController = CAPBridgeViewController()
        }
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// MARK: - Age check (18+)
//
// Texas SB 2420 (now), California AB 1043, Utah SB 142 and Louisiana HB 977
// (2027) have the App Store share an age range with apps, and the app act on
// it. Called It! is for adults, so:
//   - Apple says the law doesn't apply here (isEligibleForAgeFeatures false),
//     iOS before 26.2, or Apple can't answer at all (notAvailable,
//     invalidRequest): the app opens as before.
//   - 18 or over: the app opens.
//   - Under 18: an "adults only" screen, and the web app is never loaded.
//   - The person declines to share, declines Apple's age-sharing setup, or
//     any other error: a screen asking them to share, with Try again. The
//     app can't confirm an adult, so it doesn't open.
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
        // anywhere else is asked anything.
        guard let eligible = try? await service.isEligibleForAgeFeatures, eligible else {
            return .allowed
        }
        do {
            let response = try await service.requestAgeRange(ageGates: 18, nil, nil, in: viewController)
            guard case let .sharing(range) = response else { return .unconfirmed }
            // No lower bound means under the first gate (18). Apple may swap in
            // its own gates where a law sets them, so check the number too.
            if let lower = range.lowerBound, lower >= 18 { return .allowed }
            return .minor
        } catch let error as AgeRangeService.Error {
            // Only the two errors that mean Apple can't give an answer at all
            // open the app. Any other (on iOS 27: the person declined Apple's
            // age-sharing setup, a network failure, an account that can't share)
            // leaves adulthood unconfirmed, so it gets Try again, not the app.
            // Listed this way because the iOS 27 cases don't exist in the
            // iOS 26 SDK CI builds with.
            switch error {
            case .notAvailable, .invalidRequest:
                return .allowed
            default:
                return .unconfirmed
            }
        } catch {
            return .allowed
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
