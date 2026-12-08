cmake_minimum_required(VERSION 3.18)
project(qdecay_gpu_miner CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# Host-reference binary: always built, no CUDA/GPU required. Compiles the
# identical shared core as the CUDA miner for consensus-vector testing.
add_executable(qdecay-host-test host_reference.cpp)
target_compile_options(qdecay-host-test PRIVATE -O3 -Wall -Wextra)

# Native CUDA miner: built only when a CUDA toolkit is present (rented
# NVIDIA GPU machines). Absence of nvcc is not an error.
include(CheckLanguage)
check_language(CUDA)
if(CMAKE_CUDA_COMPILER)
  enable_language(CUDA)
  set(CMAKE_CUDA_STANDARD 17)
  set(CMAKE_CUDA_STANDARD_REQUIRED ON)
  if(NOT DEFINED CMAKE_CUDA_ARCHITECTURES)
    # Turing / Ampere / Ada (RTX 4070 = sm_89) / Hopper.
    set(CMAKE_CUDA_ARCHITECTURES "75;80;86;89;90")
  endif()
  add_executable(qdecay-gpu-miner qdecay_gpu_miner.cu)
  target_compile_options(qdecay-gpu-miner PRIVATE
    $<$<COMPILE_LANGUAGE:CUDA>:-O3>)
else()
  message(STATUS "CUDA toolkit not found: building host-reference only")
endif()
