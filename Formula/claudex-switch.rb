class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.3"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.3/claudex-switch-darwin-arm64.tar.gz"
      sha256 "517577fe9865163ff6080efb56066a747420a209d84af332afb801aeff5e4fc1"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.3/claudex-switch-darwin-x64.tar.gz"
      sha256 "808f7fca0eccaffce724012dfd3368bb29f81c9d162fc70c223e8b72c88ec61e"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.3/claudex-switch-linux-arm64.tar.gz"
      sha256 "cda39b9767ef990dc8b387986d5ad1861a745d7701d55327a5d1d2a099f862d8"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.3/claudex-switch-linux-x64.tar.gz"
      sha256 "091465ad66888f8688870e67dd98e974871cdf994dfca515c43738981838daad"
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
