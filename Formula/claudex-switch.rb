class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.43.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "53b7059b6463f3fa37e979ea5c3156a3a2e3b055dfaaf137f0721062be7eff6e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "d23d3b3656dc9497685f79cb3ff0d2f5268c1e9cf7ea59f6553168f11a384080"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "92a85873b02c0fe281c4ce68fdf2eec4b6293967220b2fc2e55b923d926eac51"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.43.2/claudex-switch-linux-x64.tar.gz"
      sha256 "228722cc7e4f46742c310058658fee65010f98a813360c6ef47fa21f2b9256a1"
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
