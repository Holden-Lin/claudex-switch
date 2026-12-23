class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.45.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.45.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "c91a4e5140aeac439f131699823789805e96b8b35bc6e37b7e4de2aecb55f0ca"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.45.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "4a38172844921f20b222fa11b4972dadfbc46055a3ab613f90bfc72bbe1133c1"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.45.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "c01b79bd8dd5fe80dd1a8470a461e640a24c7308de7675543025f9384a5298d9"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.45.0/claudex-switch-linux-x64.tar.gz"
      sha256 "7b5c3880f844d8ffe15fd995933a8316aca14d3635bf898be641010a121992ed"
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
