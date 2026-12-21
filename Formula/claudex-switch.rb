class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.40.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "b784f233ba576c069629ca0059bbf7ee2c0a786cfa5d661f78e0cc604597c412"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "f28601a9b9371a5626d3c2811271881c865b198bbe9f00acacd3c6950b32f485"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "d3dcfa5b601a815a3718e89c15d6c3e7b7153cd8a637a5681bd26e10356ecd0c"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.1/claudex-switch-linux-x64.tar.gz"
      sha256 "a162684125f6d2e49e390d02ebe803ebaa2b9f0853d09ea010d30e9350b1a79b"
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
