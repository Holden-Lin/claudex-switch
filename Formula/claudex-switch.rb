class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.32.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.32.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "82bd6d67455536505cc79067cfc248e30ba4ac49c888f341b93bc4ab61b65e31"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.32.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "7e912d7e7582f6cd821db4931905019835faeadd8e64d0342fe1d912b6671cad"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.32.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "1a377f77cdc7cd9669ce1049c861088235daeaa3c43a832efcba3acaeac373f9"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.32.0/claudex-switch-linux-x64.tar.gz"
      sha256 "d1d5144834e0aaaf7053e18e573d845002bf73f8b7140a19fcf19864adac802f"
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
