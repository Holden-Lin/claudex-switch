class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.33.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "b04739e5a47facbb5d042a5036dc65ad78a0dcb6fd337dfeddf767a8110c0ced"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "354688dbc61ca78c291d6d870c5d1313262d3b4a8805143e4e8ddfd23576e948"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "59aa8dd47e881f6e41d2e2004352cce05d31b275272559164af858d0de4e308e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.2/claudex-switch-linux-x64.tar.gz"
      sha256 "a067ba1176c1a090c4c1a4c4afd77370deb83b8da63d9aeb3008bef7bcabe39e"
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
