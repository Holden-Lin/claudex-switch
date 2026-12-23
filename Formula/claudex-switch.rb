class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.43.4"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.4/claudex-switch-darwin-arm64.tar.gz"
      sha256 "a0acb96e01595369534b5d98660e2051fafc5243cd51db2f98c7902b0b2fe321"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.4/claudex-switch-darwin-x64.tar.gz"
      sha256 "cb53ef7703072f2a1ae24568059081587dd408dd4ff2cd1e4a6a74aca1d4ef22"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.4/claudex-switch-linux-arm64.tar.gz"
      sha256 "ec8479e5bc25bb87ef8667118ec2fa3ba4995db2047885e8aeae87d706b44e05"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.4/claudex-switch-linux-x64.tar.gz"
      sha256 "d534b5d3b4accca49973e44e9749d5887c433cf47d087655a5adea553d90e6d8"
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
