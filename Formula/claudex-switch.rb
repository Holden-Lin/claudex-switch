class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.33.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "a10108a0693d5b230430fab3d8379eb91aa9f28f30430264414bcf8f6c774d62"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "c1d0e830be5aca6eed3cbb281a765636e9f7f63977fb96b2efcfc456c572aec8"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "b19ecfdef5283e36648e9fde8c1725821bf3990b551d8189f2c96d3bb5bdf2b5"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.1/claudex-switch-linux-x64.tar.gz"
      sha256 "4c8867c49f57af161277a191316f6683415256f7f54d63c7fd8f57b405b1cba6"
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
