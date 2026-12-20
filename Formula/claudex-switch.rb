class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.37.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.37.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "57498de58863086eb4041e938d231e92b2dd837df7eb7d423517cce23f734148"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.37.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "270bf0ac90a7bdbce718deee3d21423595f7c79e7777a41fe59b9f8a093b2928"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.37.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "3dba3787b689057c2c6a8a4d25471e0e07ed03febe34d49dbcba49d0a2d3211b"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.37.0/claudex-switch-linux-x64.tar.gz"
      sha256 "7841e114dd454d1653ad1c9c985514b953f65fb10cf213fea2d7e393304930e8"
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
