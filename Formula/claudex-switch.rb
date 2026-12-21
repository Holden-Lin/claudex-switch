class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.41.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "86757065998c4e964f41661fe5a3816faced119415a4bd60855f43c728f802fa"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "1b5071c2b3a3359c89bade28751d3e3f1a9f263144bf45e1b4eca8be19910c4d"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "0d8e804d0c06302d93da7e00b4c0efe03292cc0f47efdafd8f5b81f12149aa3e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.0/claudex-switch-linux-x64.tar.gz"
      sha256 "c8af5c7aa66f6d022076e706a8ad6eed7e5d0ea51f4ac540d03fac421c5ea0bc"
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
