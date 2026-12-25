class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "38a2d002ec496ecadbfc97ea36cffc513dcb18bfcf059522fc2f092dfc0147ed"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "2cfc5fb8c6c7d9f0dc773fcd0cb3a7091011b5f9d0660e890d4131515ac4b2e2"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "80f043eb0502ab49cf2cb051b0cf2fea9ba194d62dd6230a254985f4b3a679e7"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.2/claudex-switch-linux-x64.tar.gz"
      sha256 "e70b861b33d24e12cfac77011c09c8a905bcc6922d490d5e9d6bdd139f125013"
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
