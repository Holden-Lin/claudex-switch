class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "94d4a8b2141a2e375e9e18b89fbbdf93857ae4103b76f2061a5fbeb594a35015"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "a89f7927943be8ccb833dedada5183ebb2463da6f808a77c5d69d55217df2110"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "aad40702fdb7911ecd929ea88f10a7124222a09fa3b5e5c5c99545068e08bcee"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.2/claudex-switch-linux-x64.tar.gz"
      sha256 "3d25b7ea15e3ec72f0dbaba384c9cf9a8dffa6bc74d90164494723a6ac474e4b"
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
