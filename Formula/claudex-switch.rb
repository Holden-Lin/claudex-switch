class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.44.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "97eafda46faf7732f9b839ca01ef801cba66236664332938aeb9a5ecab01635b"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "29c9025143158c5fbf2e71b5a8b5b39e3fec75946c37f2a394d708dc12f5d52d"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "ff9c6b7f6568267e9b74b1c5975c9c56840066c36d1ab431fde9dbe16c256852"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.1/claudex-switch-linux-x64.tar.gz"
      sha256 "ea6b1032ecc2243da6cf360472cb7497874ddd28d5e498c80e15fc9fcc4c75af"
    end
  end

  def install
    bin.install "claudex-switch"
    (share/"doc"/"claudex-switch").install "LICENSE", "COMMERCIAL-LICENSING.md", "THIRD-PARTY-NOTICES.md"
  end

  test do
    assert_match "claudex-switch", shell_output("#{bin}/claudex-switch help")
  end
end
