class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.49.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.49.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "faf4bb3912d8fdccb32287d0fe82ecb5241b3a5e2bb47614ef9be0929c77004b"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.49.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "b955b964c0b3b31e42b7084e4f8e9d486521bba9276a1be1778ccee70e33f6da"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.49.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "bde71de027afb66ee18031d80ec97acbbeacb99388c4b0fedf452b7d8cb9661b"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.49.0/claudex-switch-linux-x64.tar.gz"
      sha256 "637450dd345b00c5aae91676a7df116bfb609e0aeb41fb255ad258057fdb915b"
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
