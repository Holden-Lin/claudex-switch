class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.50.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "c385ccfa7c856d24cf332842b1cf1a95ddf1473b33fc6af47615054482a94e0e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "86f588830a87284de5d942b1c3453b2743b75d89a496bc06add80e617de0b3d6"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "59cb93a1a08d877424f3a9bbb691173e71331db145b2a9761d6cd00cc651f6a6"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.50.2/claudex-switch-linux-x64.tar.gz"
      sha256 "d1a2e690e597bcbf7b71cfa06ad67cb13a3de0f578fedada2e0b99e4c40a7382"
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
