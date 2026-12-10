class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "4ffc37523858b655849e97f9b8da4b8dbb0d2d79a26dc5197776444c09ab7c46"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "c7896652e02de569f224b137c62785b8a71ee7e086927227d38612f4461f3c85"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "142afbfcc6f49bf7d63b4f7b29ed094912662bb625fe06c6f6526454635aff8f"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.0/claudex-switch-linux-x64.tar.gz"
      sha256 "41fcfbcd2e8ba6edd853e5759cdbba389b2a69066e4bcc89b2b67e32764ea43b"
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
