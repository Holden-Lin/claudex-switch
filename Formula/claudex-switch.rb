class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.33.4"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.4/claudex-switch-darwin-arm64.tar.gz"
      sha256 "dff018212ce1bf39aebf76ae7fb1c50ccefe3eba16e1dda98b1a7753f1eae1c4"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.4/claudex-switch-darwin-x64.tar.gz"
      sha256 "792a75de87c7c67afed818b4c664fa8bd060dc4df60450d4548c3747811a876f"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.4/claudex-switch-linux-arm64.tar.gz"
      sha256 "bae31da4b6903534f5416abb412b63999737eda719ea5e366e96c6ac4af1ac6d"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.4/claudex-switch-linux-x64.tar.gz"
      sha256 "12c6f9f93414296e9c95538f8008ff8c8dbc095ac367c32f1e9de48fbaa2cdd8"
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
