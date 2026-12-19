class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.36.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "9966300a8499e438257cc3c10f98ade5c88ca1ef380b2615b49621f1806c1121"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "50e65347ae9b24ae52c4676834faee6364a9abb506a019f3de7f57f837ddb713"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "8847782f711ec773c97a542f7575fcbb85159543a0afd7c2c38258bf7e03cca0"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.1/claudex-switch-linux-x64.tar.gz"
      sha256 "b1d577bd7ad5be3621d9576192b0589e1ad7b515ac4757dfccc093b1adc55526"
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
