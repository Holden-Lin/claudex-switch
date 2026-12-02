class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.31.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.31.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "514e44ef9211d207e9d360466adad0bb4f5bd18e3eb98a75fae176312480156d"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.31.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "e5a315ce654a30587af5b67395a8478fcedf92e4bde2f911d30b6a9d61ae5efc"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.31.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "edfcd1349403acee902737bed1d75e41179d19579350af27dd3f1c34f8fc5999"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.31.2/claudex-switch-linux-x64.tar.gz"
      sha256 "d1aa940182c4c3c5a6860c15be99983cb21e1de2d08ccc92edc787a1b6f3b8c6"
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
