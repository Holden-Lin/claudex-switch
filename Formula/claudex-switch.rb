class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.43.3"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.3/claudex-switch-darwin-arm64.tar.gz"
      sha256 "9867a62091d9d8e0356f537e73646b1f27eaa6bf2d18861f2fe6b6670cf73fb2"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.3/claudex-switch-darwin-x64.tar.gz"
      sha256 "a5a4554c606e45095eb6d4ffcb2de3cff53ac6b481625f7b31ae6103a92ea576"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.3/claudex-switch-linux-arm64.tar.gz"
      sha256 "91b74e1f9a50b1a1e3254f070fac69b2c4e3ffd3eaae25d2e9714bd172a9535c"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.3/claudex-switch-linux-x64.tar.gz"
      sha256 "83a69811b541146c50e271d8ab9db94c3476bbbbd850f8cf58590e63e5695a1c"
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
