class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.3"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.3/claudex-switch-darwin-arm64.tar.gz"
      sha256 "08eccb2db014e5906907a2a7536f10dfd69c76e32f29e8579ca88eac89b71a24"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.3/claudex-switch-darwin-x64.tar.gz"
      sha256 "d7f28ffa9d1765fba9d11c04d678666d0480593a06e08502f77242d672a17ed2"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.3/claudex-switch-linux-arm64.tar.gz"
      sha256 "a51839237b102151eb85f0f716d1ec917ed022c8eb3ced7509e5a3e9f1eaac34"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.3/claudex-switch-linux-x64.tar.gz"
      sha256 "9f96aa33e3dfe39f32dfe4b9aa67bfa956764740584981f3ec6ef9c68deb41cf"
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
