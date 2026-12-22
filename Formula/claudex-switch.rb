class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.43.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "faad10a1209dc23cabe3ae47819744f4b69ff05def15b21ad71d0731e6563ece"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "2a4304f85bd536fdb6b91d900fe6467061640a3c9bcfcf4ba9c7860dea007d1d"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "7b114733916a1f39d147aaa2e0c8cadff048d175d3f30a80b9deecb6a5b15287"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.0/claudex-switch-linux-x64.tar.gz"
      sha256 "02c7af34b6ca18cc2e6bb421809d8fbe4cd943d9dcefd5404a43cac5daf0e14c"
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
