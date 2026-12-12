class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.4"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.4/claudex-switch-darwin-arm64.tar.gz"
      sha256 "3e61a184d514e9fbf985f1c0135264bba939e9a2b929a44fad47fca2bcf0c5c6"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.4/claudex-switch-darwin-x64.tar.gz"
      sha256 "5b94b535246722a64df93c19237cd903de0c96a3ef6e1a9ce7498b8075a05a98"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.4/claudex-switch-linux-arm64.tar.gz"
      sha256 "9e956a4a13d7f39fc13c97e21fb4cc3873e1d96320d280e7f04b53068831f10d"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.4/claudex-switch-linux-x64.tar.gz"
      sha256 "60f677d79d96f88829754b78982f47a31257d7cbd408b22e3e3654918090ee88"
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
