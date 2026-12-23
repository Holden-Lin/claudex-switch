class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.43.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "7b5e51f2240c72ef547587d6bd9fdbcb5773234a3e3c7e99e13b433fe042b317"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "2173c2bd1e36b79870d6ea48135db275a9eec8ecf6e1ccfe2e3a0990b9ba9977"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "7039c1ee000c2deea3eddf3625fa9fe779a0cc191a4a1793cc3a8bd13fe943c9"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.1/claudex-switch-linux-x64.tar.gz"
      sha256 "afe30e19250694504c900fb6d6cbe4cb595fb3cbd5bd6dd56afdac28fd86da3c"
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
