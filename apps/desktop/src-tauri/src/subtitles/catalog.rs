use serde::Serialize;
#[derive(Serialize)]
pub struct Model {
    pub id: &'static str,
    pub bytes: u64,
    #[serde(skip)]
    sha: &'static str,
}
pub(super) const MODELS: &[Model] = &[
    Model {
        id: "tiny",
        bytes: 77691713,
        sha: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
    },
    Model {
        id: "base",
        bytes: 147951465,
        sha: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    },
    Model {
        id: "small",
        bytes: 487601967,
        sha: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
    },
    Model {
        id: "medium",
        bytes: 1533763059,
        sha: "6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208",
    },
    Model {
        id: "large-v3-turbo",
        bytes: 1624555275,
        sha: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
    },
    Model {
        id: "large-v3",
        bytes: 3095033483,
        sha: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
    },
    Model {
        id: "anime-whisper",
        bytes: 1519521155,
        sha: "bce42c15312fcdbdcc8432b2ce63ba967f4cc3d2cc783fd6ab2ba264caf0db8d",
    },
    Model {
        id: "qwen3-asr-0.6b",
        bytes: 1509343456 + 378575584 + 39010051,
        sha: "",
    },
];

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub(super) enum Backend {
    #[default]
    Whisper,
    Anime,
    Qwen,
}

pub(super) const QWEN_MODEL: &str = "Qwen3-ASR-0.6B-BF16.gguf";
pub(super) const QWEN_AUDIO: &str = "mmproj-Qwen3-ASR-0.6B-BF16.gguf";
pub(super) const QWEN_RUNTIME: &str = "llama-b13171-bin-win-vulkan-x64.zip";
pub(super) const RUNTIME_SHA: &str =
    "71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd";
const QWEN_REPO: &str =
    "ggml-org/Qwen3-ASR-0.6B-GGUF/resolve/b98bf4381df3b400b929dcaff0dc83b6dafe221b";

pub(super) struct Asset {
    pub name: String,
    pub bytes: u64,
    pub sha: &'static str,
    repo: &'static str,
}

impl Asset {
    pub fn verified(&self, dir: &std::path::Path) -> bool {
        use sha2::{Digest, Sha256};
        if !self.present(dir) {
            return false;
        }
        let mut hash = Sha256::new();
        std::fs::File::open(dir.join(&self.name))
            .and_then(|mut file| std::io::copy(&mut file, &mut hash))
            .is_ok()
            && format!("{:x}", hash.finalize()) == self.sha
    }
    pub fn present(&self, dir: &std::path::Path) -> bool {
        dir.join(&self.name)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == self.bytes)
    }
    pub fn url(&self, host: &str) -> String {
        if self.name == QWEN_RUNTIME {
            return format!(
                "https://github.com/ggml-org/llama.cpp/releases/download/b13171/{QWEN_RUNTIME}"
            );
        }
        format!("https://{host}/{}/{}?download=true", self.repo, self.name)
    }
}
impl Model {
    pub fn backend(&self) -> Backend {
        match self.id {
            "anime-whisper" => Backend::Anime,
            "qwen3-asr-0.6b" => Backend::Qwen,
            _ => Backend::Whisper,
        }
    }
    pub fn primary_file(&self) -> String {
        if self.backend() == Backend::Qwen {
            return QWEN_MODEL.into();
        }
        format!("ggml-{}.bin", self.id)
    }
    pub fn assets(&self) -> Vec<Asset> {
        if self.backend() == Backend::Qwen {
            return vec![
                Asset {
                    name: QWEN_RUNTIME.into(),
                    bytes: 39010051,
                    sha: RUNTIME_SHA,
                    repo: "",
                },
                Asset {
                    name: QWEN_AUDIO.into(),
                    bytes: 378575584,
                    sha: "64b9f36d7696ef6bab23c57350b96eaf076b0bfac10e1d431c160f5e0be66407",
                    repo: QWEN_REPO,
                },
                Asset {
                    name: QWEN_MODEL.into(),
                    bytes: 1509343456,
                    sha: "17bee7d9d2320b169f0ec5466567962df307640fbc5f122a41b4156cc7e290fe",
                    repo: QWEN_REPO,
                },
            ];
        }
        let repo = if self.backend() == Backend::Anime {
            "Aratako/anime-whisper-ggml/resolve/35b467f144c62a3ab2d84bfbb517d6af5135444a"
        } else {
            "ggerganov/whisper.cpp/resolve/main"
        };
        vec![Asset {
            name: self.primary_file(),
            bytes: self.bytes,
            sha: self.sha,
            repo,
        }]
    }
}
