class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.39.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.39.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "f30b7819ab47ac15010541e435ec6dd94ed06e04ecacefe59ef3cec7c1f576a4"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.39.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "d81a1e4df5077e6250615efedd5abe708b871edf25c37c1acc39b06d6542e396"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.39.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "489a1a3b82ec58df325682a1e886ebbcc33132807a2db370fa17910f69d34831"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.39.0/claudex-switch-linux-x64.tar.gz"
      sha256 "a63e9f2ad4948cef61cf328b5e916aea7d5e4442ff2ab727e6744ac83428fa4a"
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
