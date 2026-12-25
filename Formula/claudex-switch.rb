class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.50.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "d2b5acfd976bce938859e9fc5deaf62ea2be802c7bbdcdd2e6c9c022186dec19"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "a34010d4fccde7bc507d73e6e90499b6e1c705aa4b0fb6e0cb50bea77f617db1"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "f3bbe54f14f435422eb4c6b396ff4428cd80b7ed96640d34629d0ac7d654cdee"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.0/claudex-switch-linux-x64.tar.gz"
      sha256 "d018d334ffe7b06a813fdbb68581e429726d8b60c4b4accfa49ec398c9172773"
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
