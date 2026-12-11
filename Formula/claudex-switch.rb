class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "3f2726c0c488562a76b5905385aa0dfc7dd047a14777c749c49088e6aaeba38a"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "2c128b7f6021fea4ee763ffce48854ffd7c8b6c4c882342c2d6cd25b5fe88993"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "1197c8bb0eee509fa3f1f4cfbc540a31278fd3f47314d475b231d02b16741ead"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.1/claudex-switch-linux-x64.tar.gz"
      sha256 "af53b3d0052c2af6981ade48db95bba515ab06c66c4b755d7ee59e41cdf0acbe"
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
