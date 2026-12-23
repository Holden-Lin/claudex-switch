class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.44.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "d06f0405b97ac51d397a37242ff3c940bd76a1cae6acff543ec3c65e39e59a30"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "0cfc268ee43a09dbe04dd9604f0831a2673b4833926de019ae18bc80d1c3108f"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "fa4cecc0d0b6f1437a812dfd7d01aa351c2c817cf50abe3e4254a124b5eeb6bc"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.0/claudex-switch-linux-x64.tar.gz"
      sha256 "6cbb2d536b46b049375a887ea810e2d2ae600f4c64fc9728b28b3bd79d9024c6"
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
