class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.46.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.46.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "fca80283289caf241206e55759f9074298b95e492ee6bd6ee1d2e0cc0116b3c4"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.46.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "35d60acefc962fa2273f19a225dd97f966ce00346ca43b3093705600c9967b69"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.46.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "6fac4ba2f007c517e6724f0e7beecf104935d21874fbf64ceb53977d4c3aa680"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.46.0/claudex-switch-linux-x64.tar.gz"
      sha256 "4348e1c39fa6c82c64e9d35e24b63f94fe9693b38ebbde890f89f909bb3b98ac"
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
