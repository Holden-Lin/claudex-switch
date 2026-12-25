class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.5"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.5/claudex-switch-darwin-arm64.tar.gz"
      sha256 "98b5f50a7a46461b183dacdb9caec57fbb129d26737c725fe65c08c9fc14bdd6"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.5/claudex-switch-darwin-x64.tar.gz"
      sha256 "e80499f9cef16c18e48a4a9ee1e075de089929af31e432ad998d2ecbe9f82240"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.5/claudex-switch-linux-arm64.tar.gz"
      sha256 "9158b561dfa7f7a37131a92502a5d7ff48ceb16160620aa8e329cbedf2a9424c"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.5/claudex-switch-linux-x64.tar.gz"
      sha256 "c5b7877df2312b2e37c550c569d0b695384d84994237c80658f0afcf5a30254a"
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
