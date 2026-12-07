class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.33.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "764ad649d31c1264c035e18b18863207d92386e64e6e63fc1735ecd343454c8c"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "f216e11a113f60205fb13d9a6fc61f3409992e8cefebd32824acff24cb6d2389"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "fb4d8a24885be7a8ed93ec81b587c9db8353f31d51b5ba942835e6a6f5dca4ab"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.0/claudex-switch-linux-x64.tar.gz"
      sha256 "5e44455c9afdf321632ee96d0bf970a0a4de3d88a32e9748d9fdd9c04d34c556"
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
